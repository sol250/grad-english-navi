"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ScheduleData } from "@/lib/db";
import { calendarEvents, icsHref, type CalEvent } from "@/lib/calendar";
import {
  ADMISSION_YEARS,
  ALT_ID,
  altProgramClosed,
  altProgramFor,
  ALT_PROGRAM_COMMON,
  CRITERIA_SOURCE,
  buildExams,
  EXAM_GROUPS,
  gradTerms,
  LATER_TERM,
  PROCESSING_DAYS,
  SCORE_RULES,
  termLabel,
  validTermId,
  type AltProgram,
  type ExamGroupId,
} from "@/lib/data";
import {
  canShareImage,
  downloadImage,
  isInAppBrowser,
  isIos,
  isKakaoTalk,
  isMobileDevice,
  makeScheduleImage,
  shareImage,
  type MadeImage,
} from "@/lib/exportImage";
import type { Choices } from "@/lib/progress";
import {
  ALT_NOTE,
  CERT_CHECK,
  altTimelineItems,
  applyChoice,
  criterionFor,
  criterionValue,
  ddayInfo,
  deadlines,
  departmentsOf,
  diffDays,
  examAllowed,
  formatDate,
  formatDateLong,
  formatDateShortYear,
  judgeCriteria,
  planBadge,
  planExam,
  planNote,
  roundLabel,
  timelineItems,
  timelinePill,
  type DdayTone,
  type ExamPlan,
  type TimelineItem,
} from "@/lib/plan";

type Step = "start" | "grade" | "input" | "criteria" | "exams" | "plan" | "notify" | "send";
type OpenGroup = ExamGroupId | "alt" | null;
type NotifyState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "error"; message: string }
  | { status: "done"; link: string | null };
type ImageView = {
  img: MadeImage;
  canShare: boolean;
  canDownload: boolean;
  /** 카카오톡 안이면 다른 브라우저로 여는 버튼을 보여 준다 */
  kakao: boolean;
  inApp: boolean;
};

const STEP_ORDER: Step[] = ["grade", "input", "criteria", "exams", "plan", "notify", "send"];
const STEP_LABEL: Record<Step, string> = {
  start: "시작",
  grade: "학년",
  input: "학번·학과",
  criteria: "내 기준",
  exams: "인증 방법",
  plan: "내 일정",
  notify: "알림 선택",
  send: "알림 등록",
};

/** 메일 주소의 @ 뒷부분 선택지. 이 밖의 주소는 "직접 입력"으로 받는다. */
const MAIL_DOMAINS = ["naver.com", "gmail.com", "gachon.ac.kr", "daum.net", "kakao.com"];
const CUSTOM_DOMAIN = "custom";

function localToday(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 가까운 날짜는 월/일(요일), 1년 넘게 남은 날짜는 연도까지 */
export function showDate(today: string, iso: string): string {
  return diffDays(today, iso) > 300 ? formatDateLong(iso) : formatDate(iso);
}

/** 화면에서 고른 내용. 다른 브라우저에서 이어 볼 때 주소에 담는다 (이메일은 담지 않는다). */
type Picked = {
  /** 학년 (1~4). 예전에 만든 주소에는 없다 */
  grade: number | null;
  year: number;
  dept: string | null;
  termId: string;
  selected: string[];
  choices: Choices;
};

function pickedToQuery(s: Picked): string {
  const p = new URLSearchParams();
  p.set("y", String(s.year));
  if (s.dept) p.set("d", s.dept);
  p.set("t", s.termId);
  if (s.grade !== null) p.set("g", String(s.grade));
  p.set("e", s.selected.join(","));
  if (Object.keys(s.choices).length > 0) p.set("c", JSON.stringify(s.choices));
  return p.toString();
}

/** 주소에 담긴 내용을 읽는다. 아는 값만 받고, 하나라도 맞지 않으면 null. */
function pickedFromQuery(search: string): Picked | null {
  const p = new URLSearchParams(search);
  if (!p.has("y") || !p.has("t") || !p.has("e")) return null;
  const year = Number(p.get("y"));
  const termId = p.get("t");
  if (!ADMISSION_YEARS.includes(year) || !validTermId(termId)) return null;
  const depts = departmentsOf(year);
  const d = p.get("d");
  const dept = d !== null && depts.includes(d) ? d : null;
  if (depts.length > 0 && dept === null) return null;
  const known = new Set<string>([...buildExams(null, "global").map((e) => e.id), ALT_ID]);
  const selected = [...new Set((p.get("e") ?? "").split(","))].filter((id) => known.has(id));
  if (selected.length === 0) return null;
  const choices: Choices = {};
  try {
    const raw: unknown = JSON.parse(p.get("c") ?? "{}");
    if (typeof raw === "object" && raw !== null) {
      for (const [key, value] of Object.entries(raw)) {
        if (known.has(key) && typeof value === "string" && value.length <= 100) choices[key] = value;
      }
    }
  } catch {
    // 회차 선택을 읽지 못하면 가장 빠른 회차로 보여 준다.
  }
  const g = Number(p.get("g"));
  const grade = [1, 2, 3, 4].includes(g) ? g : null;
  return { grade, year, dept, termId, selected, choices };
}

/** 새로고침해도 이어서 볼 수 있게 이 탭에만 남겨 두는 내용 (이메일은 남기지 않는다). */
const SAVE_KEY = "grad-navi:progress";
type Kept = {
  step: Step;
  grade: number | null;
  year: number | null;
  dept: string | null;
  termId: string | null;
  selected: string[];
  choices: Choices;
};

/** 탭에 남겨 둔 내용을 읽는다. 아는 값만 받고, 첫 화면이었거나 읽지 못하면 null. */
function readKept(): Kept | null {
  try {
    const raw: unknown = JSON.parse(window.sessionStorage.getItem(SAVE_KEY) ?? "null");
    if (typeof raw !== "object" || raw === null) return null;
    const r = raw as Record<string, unknown>;
    const step = STEP_ORDER.find((s) => s === r.step);
    if (!step) return null;
    const grade = [1, 2, 3, 4].find((g) => g === r.grade) ?? null;
    const year = ADMISSION_YEARS.find((y) => y === r.year) ?? null;
    const termId = typeof r.termId === "string" && validTermId(r.termId) ? r.termId : null;
    const depts = year === null ? [] : departmentsOf(year);
    const dept = typeof r.dept === "string" && depts.includes(r.dept) ? r.dept : null;
    const known = new Set<string>([...buildExams(null, "global").map((e) => e.id), ALT_ID]);
    const selected = Array.isArray(r.selected)
      ? [...new Set(r.selected.filter((x): x is string => typeof x === "string" && known.has(x)))]
      : [];
    const choices: Choices = {};
    if (typeof r.choices === "object" && r.choices !== null) {
      for (const [key, value] of Object.entries(r.choices)) {
        if (known.has(key) && typeof value === "string" && value.length <= 100) choices[key] = value;
      }
    }
    return { step, grade, year, dept, termId, selected, choices };
  } catch {
    return null;
  }
}

/**
 * 가려는 단계가 지금 입력된 내용으로 볼 수 있는 단계인지 보고, 아니면 볼 수 있는 가장 먼 단계로 바꾼다.
 * 브라우저의 뒤로·앞으로 가기와 새로고침 복원에서 쓴다. 메일 주소를 받는 마지막 단계는 다시 열지 않는다.
 */
function clampStep(target: Step, d: Omit<Kept, "step" | "choices">): Step {
  if (target === "start") return "start";
  let max: Step = "grade";
  // 학년 없이 만든 예전 주소로 들어온 경우도 있어, 학번이 있으면 학년 단계는 지난 것으로 본다.
  if (d.termId !== null && (d.grade !== null || d.year !== null)) max = "input";
  if (max === "input" && d.year !== null && (d.dept !== null || departmentsOf(d.year).length === 0)) {
    max = "exams";
  }
  if (max === "exams" && d.selected.length > 0) max = "notify";
  return STEP_ORDER.indexOf(target) <= STEP_ORDER.indexOf(max) ? target : max;
}

/** 자동 점검 시각을 한국 시간 "12/5 09:19" 로 */
function checkedLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${Number(get("month"))}/${Number(get("day"))} ${get("hour")}:${get("minute")}`;
}

export default function Wizard() {
  const [step, setStep] = useState<Step>("start");
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  // 졸업 시기는 학생이 직접 고를 때까지 비워 둔다.
  const [termId, setTermId] = useState<string | null>(null);
  // 학년. 1~3학년은 졸업 시기를 묻지 않고 기한 없는 일정으로 안내한다.
  const [grade, setGrade] = useState<number | null>(null);
  // 고른 인증 방법: 시험 id 와, 대체프로그램을 넣었으면 ALT_ID
  const [selected, setSelected] = useState<string[]>([]);
  const [openGroup, setOpenGroup] = useState<OpenGroup>(null);
  // 오늘 날짜는 버튼을 누르는 순간에 정한다 (렌더 중에 시계를 읽지 않는다).
  const [today, setToday] = useState<string | null>(null);

  // 졸업 시기 선택지는 오늘 날짜로 계산한다. 해가 바뀌면 저절로 다음 학기로 넘어간다.
  const terms = useMemo(() => (today ? gradTerms(today) : []), [today]);
  // 화면 위에 보여 주는 한마디. 1~3학년은 졸업 시기 대신 학년으로 보여 준다.
  const label =
    grade !== null && grade < 4 ? `${grade}학년` : termId && today ? termLabel(termId, today) : "";
  const { certifyBy, applyBy } = deadlines(termId ?? LATER_TERM);
  const hasDeadline = certifyBy !== null && applyBy !== null;
  // 가장 가까운 졸업 시기가 아니라 그다음 시기를 고른 4학년 (예: 12월에 고른 8월 졸업).
  // 기한이 멀어 지금 접수 마감보다 시험 기간이 쓸모 있고, 다음 학기 일정은 아직 공지 전이다.
  // 앞 시기가 선택지에서 빠지면(2/1, 8/1) 저절로 가장 가까운 시기가 되어 마감 표시로 바뀐다.
  const farTerm = hasDeadline && terms.length > 1 && termId === terms[1].id;

  const yearDepts = useMemo(() => (year === null ? [] : departmentsOf(year)), [year]);
  const hasTable = year !== null && yearDepts.length > 0;
  const filteredDepts = useMemo(() => {
    const q = query.trim();
    return q === "" ? yearDepts : yearDepts.filter((d) => d.includes(q));
  }, [query, yearDepts]);

  const criteria = year !== null ? judgeCriteria(year, dept) : null;
  const row = criteria?.status === "ok" ? criteria.row : null;

  // 승인된 실제 일정. 못 가져오면 기본 일정으로 계속 동작한다.
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/schedule")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: ScheduleData | null) => {
        if (alive && json) setSchedule(json);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const plans: ExamPlan[] = useMemo(() => {
    if (!today || !termId) return [];
    return buildExams(schedule, "global")
      .filter((e) => examAllowed(row, e))
      .map((e) => planExam(e, termId, today));
  }, [today, termId, schedule, row]);
  // 시험 id → 학생이 직접 고른 회차. 고르지 않은 시험은 가장 빠른 회차로 안내한다.
  const [choices, setChoices] = useState<Choices>({});
  // 알림에서 뺀 일정 id. 비어 있으면 고른 일정을 모두 알린다.
  const [muted, setMuted] = useState<string[]>([]);
  const chosenPlans = plans
    .filter((p) => selected.includes(p.exam.id) && p.recommended)
    .map((p) => applyChoice(p, choices[p.exam.id]));

  const altProgram = today && termId ? altProgramFor(schedule, termId, today) : undefined;
  const altChosen = altProgram !== undefined && selected.includes(ALT_ID);
  const chosenNames = [...chosenPlans.map((p) => p.exam.name), ...(altChosen ? ["대체프로그램"] : [])];

  // 이 졸업 학기에 맞는 대체프로그램이 있었지만 접수가 끝났는지 (아직 공지 전인 것과 구분한다)
  const altClosed =
    today !== null && termId !== null && !altProgram && altProgramClosed(schedule, termId, today);
  // 기한 안에 끝낼 수 있는 방법이 하나도 없는지. 마감 직전에 들어온 학생에게 따로 안내한다.
  const nothingLeft =
    hasDeadline &&
    plans.length > 0 &&
    plans.every((p) => p.noSchedule || p.feasible.length === 0) &&
    !altProgram;

  // 기한 없는 수시 응시는 정해진 마감이 없어 캘린더에도 메일에도 알릴 날짜가 없다.
  const noAlertPlans = chosenPlans.filter((p) => p.rolling && !p.last);
  // 알림을 받을 일정. 알림 단계에서 체크를 뺀 것은 캘린더와 메일 모두에서 빠진다.
  const picks: { id: string; name: string }[] = [
    ...chosenPlans
      .filter((p) => !noAlertPlans.includes(p))
      .map((p) => ({ id: p.exam.id, name: p.exam.name })),
    ...(altChosen ? [{ id: ALT_ID, name: "대체프로그램" }] : []),
  ];
  const alertNames = picks.filter((x) => !muted.includes(x.id)).map((x) => x.name);
  const alertPlans = chosenPlans.filter(
    (p) => !noAlertPlans.includes(p) && !muted.includes(p.exam.id),
  );
  const altAlert = altChosen && !muted.includes(ALT_ID);
  const calEvents =
    today && termId
      ? calendarEvents({
          plans: alertPlans,
          termId,
          alt: altAlert && altProgram ? altProgram : null,
          today,
        })
      : [];

  const canSubmitGrade = grade !== null && termId !== null;
  const canSubmitInput = termId !== null && year !== null && (dept !== null || !hasTable);
  // 대체프로그램은 3학년부터 신청할 수 있다. 학년을 모르면(예전 주소) 막지 않는다.
  const altAllowed = grade === null || grade >= 3;

  // 다른 브라우저에서 이어 보기: 주소에 담긴 내용이 있으면 바로 내 일정을 연다.
  // (카카오톡 안에서는 이미지가 저장되지 않아, 같은 일정을 바깥 브라우저에서 열어 준다.)
  // 주소에 없으면, 새로고침 전에 이 탭에서 보던 곳을 다시 연다.
  const restoredOnce = useRef(false);
  // 단계가 브라우저의 뒤로·앞으로 가기나 복원으로 바뀌었는지 (그때는 방문 기록을 새로 쌓지 않는다)
  const fromHistory = useRef(false);
  useEffect(() => {
    if (restoredOnce.current) return;
    restoredOnce.current = true;
    const saved = pickedFromQuery(window.location.search);
    if (saved) {
      window.history.replaceState(null, "", window.location.pathname);
      queueMicrotask(() => {
        setGrade(saved.grade);
        setYear(saved.year);
        setDept(saved.dept);
        setTermId(saved.termId);
        setSelected(saved.selected);
        setChoices(saved.choices);
        setToday(localToday());
        setStep("plan");
      });
      return;
    }
    // 새로고침이나 뒤로 가기로 돌아온 경우에만 이어서 보여 준다. 주소를 새로 열면 첫 화면부터 시작한다.
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "reload" && nav?.type !== "back_forward") return;
    const kept = readKept();
    if (!kept) return;
    const next = clampStep(kept.step, kept);
    queueMicrotask(() => {
      setGrade(kept.grade);
      setYear(kept.year);
      setDept(kept.dept);
      setTermId(kept.termId);
      setSelected(kept.selected);
      setChoices(kept.choices);
      setToday(localToday());
      // 보던 화면 그대로 이어지는 것이므로 방문 기록은 쌓지 않고, 지금 기록에 단계만 적어 둔다.
      fromHistory.current = true;
      window.history.replaceState({ step: next }, "");
      setStep(next);
    });
  }, []);

  // 입력한 내용을 이 탭에 남긴다. 위의 복원이 먼저 읽은 뒤에 실행된다.
  useEffect(() => {
    try {
      const kept: Kept = { step, grade, year, dept, termId, selected, choices };
      window.sessionStorage.setItem(SAVE_KEY, JSON.stringify(kept));
    } catch {
      // 저장이 막힌 브라우저에서는 새로고침 복원만 안 될 뿐, 화면은 그대로 동작한다.
    }
  }, [step, grade, year, dept, termId, selected, choices]);

  // 브라우저의 뒤로·앞으로 가기를 화면 단계와 맞춘다. 단계가 바뀔 때마다 방문 기록을 하나 쌓는다.
  const latest = useRef({ step, grade, year, dept, termId, selected });
  useEffect(() => {
    latest.current = { step, grade, year, dept, termId, selected };
  });
  // 마지막으로 기록에 반영한 단계. 같은 단계로 다시 불려도(개발 모드의 이중 실행) 기록을 또 쌓지 않는다.
  const seenStep = useRef<Step | null>(null);
  useEffect(() => {
    const prev = seenStep.current;
    seenStep.current = step;
    if (prev === null) {
      // 처음에는 지금 기록에 단계만 적어 둔다. 새로고침 복원은 복원한 단계로 다시 적는다.
      window.history.replaceState({ step }, "");
      return;
    }
    if (prev === step) return;
    if (fromHistory.current) {
      fromHistory.current = false;
      return;
    }
    window.history.pushState({ step }, "");
  }, [step]);
  useEffect(() => {
    function onPop(e: PopStateEvent) {
      const s = (e.state as { step?: unknown } | null)?.step;
      const target: Step = typeof s === "string" && s in STEP_LABEL ? (s as Step) : "start";
      const next = clampStep(target, latest.current);
      if (next === latest.current.step) return;
      fromHistory.current = true;
      setToday((t) => t ?? localToday());
      setStep(next);
      window.scrollTo(0, 0);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // 익명 사용 기록. 어느 단계까지 갔는지와 고른 학번·학과·시험만 남긴다 (이메일·이름은 남기지 않는다).
  const visitId = useRef<string | null>(null);
  function logStep(name: string) {
    if (visitId.current === null) visitId.current = crypto.randomUUID();
    fetch("/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visit: visitId.current, step: name, year, dept, termId, exams: selected }),
      keepalive: true,
    }).catch(() => {});
  }
  // 단계가 바뀔 때마다 한 줄씩 남긴다. 기록이 실패해도 화면은 그대로 동작한다.
  useEffect(() => {
    logStep(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  /** 입력한 내용을 모두 지우고 첫 화면으로 돌아간다. */
  function restart() {
    setYear(null);
    setDept(null);
    setQuery("");
    setTermId(null);
    setGrade(null);
    setSelected([]);
    setChoices({});
    setOpenGroup(null);
    setMuted([]);
    setChannels({ calendar: false, mail: false });
    setEmailId("");
    setEmailDomain("");
    setEmailCustom("");
    setNotify({ status: "idle" });
    setStep("start");
    window.scrollTo(0, 0);
  }

  // 알림 받는 방법. 캘린더와 메일을 따로 또는 함께 고를 수 있다.
  const [channels, setChannels] = useState({ calendar: false, mail: false });
  // 메일 주소는 아이디와 @ 뒷부분을 나눠 받는다. 뒷부분은 목록에서 고르거나 직접 입력한다.
  const [emailId, setEmailId] = useState("");
  const [emailDomain, setEmailDomain] = useState("");
  const [emailCustom, setEmailCustom] = useState("");
  const mailDomain = emailDomain === CUSTOM_DOMAIN ? emailCustom.trim() : emailDomain;
  const email = emailId.trim() !== "" && mailDomain !== "" ? `${emailId.trim()}@${mailDomain}` : "";
  const [notify, setNotify] = useState<NotifyState>({ status: "idle" });
  // 휴대폰에서는 파일 내려받기가 막히는 브라우저가 많아, 만든 이미지를 화면에 띄워 저장하게 한다.
  const [imageView, setImageView] = useState<ImageView | null>(null);
  const [imageError, setImageError] = useState(false);
  // 화면 아래에 잠깐 뜨는 한 줄 알림 (이미지를 내려받았을 때)
  const [toast, setToast] = useState<string | null>(null);

  /** 아이디 칸에 주소 전체를 붙여 넣거나 자동 완성하면 @ 앞뒤로 나눠 담는다. */
  function typeEmailId(value: string) {
    const at = value.indexOf("@");
    if (at < 0) {
      setEmailId(value);
      return;
    }
    setEmailId(value.slice(0, at));
    const rest = value.slice(at + 1).trim().toLowerCase();
    if (!rest.includes(".")) return;
    if (MAIL_DOMAINS.includes(rest)) setEmailDomain(rest);
    else {
      setEmailDomain(CUSTOM_DOMAIN);
      setEmailCustom(rest);
    }
  }

  // 캘린더 버튼을 처음 누른 순간을 한 번만 기록한다 (어느 방법을 쓰는지 보기 위해서다).
  const calendarLogged = useRef(false);
  function logCalendar() {
    if (calendarLogged.current) return;
    calendarLogged.current = true;
    logStep("calendar");
  }

  async function subscribe() {
    if (year === null || !termId) return;
    setNotify({ status: "sending" });
    // 일정표에 보이는 회차를 그대로 기록한다. 접수한 뒤에도 같은 회차를 보여 주기 위해서다.
    const rounds: Choices = {};
    for (const p of alertPlans) {
      if (!p.rolling && p.recommended) rounds[p.exam.id] = p.recommended.round;
    }
    if (altAlert && altProgram) rounds[ALT_ID] = altProgram.applyTo;
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          year,
          dept,
          termId,
          exams: [...alertPlans.map((p) => p.exam.id), ...(altAlert ? [ALT_ID] : [])],
          choices: rounds,
        }),
      });
      const json = (await res.json()) as { error?: string; link?: string };
      if (!res.ok) setNotify({ status: "error", message: json.error ?? "등록하지 못했습니다." });
      else {
        setNotify({ status: "done", link: json.link ?? null });
        logStep("subscribed");
      }
    } catch {
      setNotify({ status: "error", message: "서버에 연결하지 못했습니다." });
    }
  }

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  /** 일정표 하나를 이미지 한 장으로 만든다. only 는 시험 id 또는 ALT_ID. */
  async function saveImage(only: string) {
    if (!today || year === null || !termId) return;
    setImageError(false);
    const section = (name: string, note: string, items: TimelineItem[]) => ({
      name,
      note,
      items: items.map((it, i) => ({
        label: it.label,
        dateText: `${showDate(today, it.date)}${it.dateSuffix ?? ""}`,
        pill: timelinePill(items, today, i),
        hint: it.hint,
        accent: it.accent,
      })),
    });
    const plan = chosenPlans.find((p) => p.exam.id === only);
    const one = plan
      ? section(
          plan.exam.name,
          planNote(plan, hasDeadline),
          timelineItems(plan, termId, row ? criterionFor(row, plan.exam) : null),
        )
      : only === ALT_ID && altChosen && altProgram
        ? section("대체프로그램", ALT_NOTE, altTimelineItems(altProgram))
        : null;
    if (!one) return;
    const img = makeScheduleImage({
      subtitle: `${year}학번${dept ? ` · ${dept}` : ""} · ${label}`,
      sections: [one],
      footer: [
        `${formatDateLong(today)}에 만든 일정입니다. 기준 점수와 시험 일정은 실제와 다를 수 있습니다.`,
        "기준과 마감은 반드시 학교·학과 공지에서 직접 확인하세요.",
      ],
      fileName: `졸업영어내비_${one.name.replace(/\s+/g, "")}_${today}.png`,
    });
    if (!img) {
      setImageError(true);
      return;
    }
    if (!isMobileDevice()) {
      downloadImage(img);
      return;
    }
    const inApp = isInAppBrowser();
    const view: ImageView = {
      img,
      canShare: canShareImage(img),
      canDownload: !inApp,
      kakao: isKakaoTalk(),
      inApp,
    };
    // 앱 안 브라우저(카카오톡 등)는 내려받기와 공유가 막혀 있어, 이미지를 띄워 길게 눌러 저장하게 한다.
    if (inApp) {
      setImageView(view);
      return;
    }
    // 아이폰은 웹에서 사진첩에 바로 넣을 수 없다. 공유 창을 바로 열어 "이미지 저장"을 누르게 한다.
    if (isIos()) {
      if (view.canShare && (await shareImage(img))) return;
      setImageView(view);
      return;
    }
    // 안드로이드는 바로 내려받는다. 갤러리의 다운로드 폴더에 들어간다.
    downloadImage(img);
    setToast("이미지를 저장했습니다. 갤러리에서 확인해 주세요.");
    setTimeout(() => setToast(null), 3500);
  }

  /** 카카오톡 안에서: 지금 일정을 그대로 기기의 기본 브라우저에서 연다. */
  function openOutside() {
    if (year === null || !termId) return;
    const url = `${window.location.origin}/?${pickedToQuery({ grade, year, dept, termId, selected, choices })}`;
    window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`;
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-white shadow-sm">
      <header className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
        <button
          type="button"
          onClick={() => setStep("start")}
          className="text-lg font-bold tracking-tight text-blue-800"
        >
          졸업영어 내비
        </button>
      </header>

      {step !== "start" && <Progress step={step} />}

      <main className="flex-1 px-5 py-5">
        {step === "start" && (
          <section
            className="flex flex-col"
            // 화면이 낮은 폰에서는 촘촘하게, 높은 폰에서는 간격이 자연스럽게 벌어진다.
            style={{
              gap: "clamp(1rem, calc(1rem + (100dvh - 600px) * 0.1), 2.75rem)",
              paddingTop: "clamp(0px, calc((100dvh - 600px) * 0.1), 2.25rem)",
            }}
          >
            <div>
              <p className="text-sm font-semibold text-blue-700">가천대학교 글로벌캠퍼스 외국어졸업인증</p>
              <h1
                className="mt-1.5 font-bold leading-snug text-slate-900"
                style={{ fontSize: "clamp(26px, calc(26px + (100dvh - 600px) * 0.03), 32px)" }}
              >
                졸업사정 전에,
                <br />
                인증을 놓치지 않게
              </h1>
              <p className="mt-2.5 text-[15px] leading-relaxed text-slate-600">
                학년·학번·학과를 입력하면
                <br />
                기준 점수와 인증 일정을 안내합니다.
              </p>
            </div>
            <ul
              className="flex flex-col rounded-2xl border border-slate-200 px-4 text-sm text-slate-700"
              style={{
                gap: "clamp(0.625rem, calc(0.625rem + (100dvh - 600px) * 0.05), 1.5rem)",
                paddingBlock: "clamp(0.75rem, calc(0.75rem + (100dvh - 600px) * 0.04), 1.5rem)",
              }}
            >
              <Feature n="1" title="내 기준 확인" body="학번·학과에 맞는 기준 점수" />
              <Feature n="2" title="인증 방법 비교" body="공인시험 · 교내 모의시험 · 대체프로그램" />
              <Feature n="3" title="내 일정" body="마감부터 인증 기한까지 · 이미지 저장" />
            </ul>
            <PrimaryButton
              onClick={() => {
                setToday(localToday());
                setStep("grade");
              }}
            >
              내 기준 확인하기
            </PrimaryButton>
          </section>
        )}

        {step === "grade" && (
          <section className="flex flex-col gap-9">
            <Title title="학년을 선택해 주세요" sub="가입 없이 바로 확인할 수 있습니다." />

            <Field label="학년">
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3, 4].map((g) => (
                  <Chip
                    key={g}
                    active={g === grade}
                    onClick={() => {
                      if (g === grade) return;
                      setGrade(g);
                      // 1~3학년은 졸업 시기를 묻지 않는다. 4학년은 아래에서 직접 고른다.
                      setTermId(g < 4 ? LATER_TERM : null);
                      setSelected([]);
                      setChoices({});
                    }}
                  >
                    {g}학년
                  </Chip>
                ))}
              </div>
              <p className="mt-3 text-sm text-slate-500">
                초과학기·졸업유예는 4학년을 선택해 주세요.
              </p>
            </Field>

            {grade === 4 && (
              <Field label="졸업 예정 시기">
                <div className="flex flex-wrap gap-2">
                  {terms.map((t) => (
                    <Chip
                      key={t.id}
                      active={t.id === termId}
                      onClick={() => {
                        setTermId(t.id);
                        setSelected([]);
                        setChoices({});
                      }}
                    >
                      {t.label}
                    </Chip>
                  ))}
                </div>
              </Field>
            )}

            <PrimaryButton disabled={!canSubmitGrade} onClick={() => setStep("input")}>
              다음
            </PrimaryButton>
          </section>
        )}

        {step === "input" && (
          <section className="flex flex-col gap-9">
            <Title title="학번과 학과를 선택해 주세요" />

            <Field label="학번">
              <div className="flex flex-wrap gap-2">
                {ADMISSION_YEARS.map((y) => (
                  <Chip
                    key={y}
                    active={y === year}
                    onClick={() => {
                      setYear(y);
                      setDept(null);
                      setQuery("");
                    }}
                  >
                    {y}학번
                  </Chip>
                ))}
              </div>
            </Field>

            <Field label="학과(전공)">
              {year === null && (
                <p className="text-sm text-slate-500">
                  학번을 먼저 선택해 주세요.
                  <br />
                  학번마다 학과 이름과 기준이 다릅니다.
                </p>
              )}
              {year !== null && !hasTable && (
                <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  {year}학번 기준표는 아직 확보하지 못했습니다.
                  <br />
                  일정만 먼저 확인할 수 있습니다.
                </p>
              )}
              {hasTable && (
                <>
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="학과 이름으로 검색 (예: 보안)"
                    className="w-full rounded-xl border border-slate-300 px-4 py-3 text-base outline-none focus:border-blue-600"
                  />
                  <div className="mt-3 flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                    {filteredDepts.map((d) => (
                      <Chip key={d} active={d === dept} onClick={() => setDept(d)}>
                        {d}
                      </Chip>
                    ))}
                    {filteredDepts.length === 0 && (
                      <p className="text-sm text-slate-500">
                        {year}학번 기준표에 없는 이름입니다.
                        <br />
                        다른 이름으로 검색해 주세요.
                      </p>
                    )}
                  </div>
                </>
              )}
            </Field>

            <NavButtons
              onBack={() => setStep("grade")}
              onNext={() => setStep("criteria")}
              nextLabel="내 기준 보기"
              nextDisabled={!canSubmitInput}
            />
          </section>
        )}

        {step === "criteria" && year !== null && criteria && today && (
          <section className="flex flex-col gap-4">
            <Title
              title="내 외국어졸업인증 기준"
              sub={`${year}학번${dept ? ` · ${dept}` : ""} · ${label}`}
            />

            {!hasDeadline && (
              <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3.5 text-sm leading-relaxed text-blue-900">
                {/* 국제어학원 안내: 한번 인증되면 철회 불가, 유효기간 만료 최소 1주일 전에 제출 */}
                <p className="font-bold">미리 인증해 둘 수 있습니다</p>
                <p className="mt-1">
                  한번 인증되면 철회되지 않습니다.
                  <br />
                  유효기간(2년) 만료 1주일 전까지 신청하세요.
                </p>
              </div>
            )}

            {row ? (
              <div className="rounded-2xl border border-slate-200 px-5 pb-2 pt-5">
                <p className="text-sm text-slate-500">TOEIC 기준</p>
                <p className="mt-1 text-4xl font-bold text-slate-900">
                  {row.toeic}점 <span className="text-xl font-semibold text-slate-500">이상</span>
                </p>
                <p className="mt-5 text-sm font-semibold text-slate-800">
                  다른 시험으로 인증하면{" "}
                  <span className="font-normal text-slate-500">(아래 점수 이상)</span>
                </p>
                <div className="mt-2 divide-y divide-slate-200 border-y border-slate-200 text-sm">
                  <Row tight label="TOEIC Speaking" value={criterionValue(row, "toeicSpeaking")} />
                  <Row tight label="OPIc" value={criterionValue(row, "opic")} />
                  <Row tight label="TOEFL iBT" value={criterionValue(row, "toefl")} />
                  <Row tight label="G-TELP" value={criterionValue(row, "gtelp")} />
                  <Row tight label="TEPS" value={criterionValue(row, "teps")} />
                  <Row tight label="IELTS" value={criterionValue(row, "ielts")} />
                  <Row tight label="HSK (중국어)" value={row.hsk ? "3급" : "불인정"} />
                </div>
                <OutLink href={CRITERIA_SOURCE.url} className="mt-1" />
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
                <p className="font-semibold text-amber-900">확인 필요</p>
                <p className="mt-1 text-sm leading-relaxed text-amber-900">
                  {criteria.status === "unknown" ? criteria.reason : ""}
                  <br />
                  추측한 값은 안내하지 않습니다.
                  <br />
                  학교 홈페이지의 학번별 기준표나 학과 사무실에서 본인 기준을 확인해 주세요.
                </p>
                <OutLink href={CRITERIA_SOURCE.url} className="mt-1" />
              </div>
            )}

            {hasDeadline && (
              <div className="rounded-2xl border border-slate-200 px-5 py-3 text-sm">
                <Row
                  dark
                  // 디데이는 이름 옆에 둔다. 날짜 옆에 두면 아래 줄 날짜와 오른쪽 끝이 어긋난다.
                  label={
                    <span className="flex items-center gap-2">
                      인증 신청 권장일
                      <DdayPill today={today} date={applyBy} />
                    </span>
                  }
                  value={<span className="font-bold">{formatDate(applyBy)}</span>}
                />
                <Row dark label="인증 기한" value={formatDate(certifyBy)} />
                <p className="mt-1 pb-1.5 text-xs leading-relaxed text-slate-900">
                  {certifyBy < today ? (
                    // 기한을 넘긴 학생: 인증 자체는 계속 받을 수 있다 (국제어학원 안내).
                    <>
                      인증 기한이 지났습니다.
                      <br />
                      기한이 지나도 인증은 가능합니다.
                    </>
                  ) : (
                    <>
                      인증은 {formatDate(certifyBy)}까지 완료해야 합니다.
                      <br />
                      처리 기간을 고려해 {PROCESSING_DAYS}일 전 신청을 권장합니다.
                    </>
                  )}
                </p>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 px-5 py-4 text-sm leading-relaxed">
              <p className="font-semibold text-slate-800">이미 기준 점수가 있다면</p>
              <p className="mt-1 text-slate-600">
                시험을 다시 보지 않고 바로 인증 신청할 수 있습니다.
                <br />
                학사행정 &gt; 외국어능력졸업인증신청
              </p>
              <p className="mt-1.5 text-slate-600">성적표를 인쇄해 사진·스캔 파일로 올립니다.</p>
            </div>

            <div className="rounded-2xl border border-slate-200 p-5">
              <p className="text-sm font-semibold text-slate-800">성적 인정 조건</p>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-600">
                {SCORE_RULES.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>

            <Notice />
            <NavButtons
              onBack={() => setStep("input")}
              onNext={() => setStep("exams")}
              nextLabel="인증 방법 보기"
            />
          </section>
        )}

        {step === "exams" && today && (
          <section className="flex flex-col gap-4">
            <Title
              title="인증 방법을 선택해 주세요"
              sub={
                hasDeadline
                  ? `인증 신청 권장일 ${formatDate(applyBy)}까지 성적이 발표되는 회차 기준입니다.\n여러 개를 선택할 수 있습니다.`
                  : "현재 신청할 수 있는 회차 기준입니다.\n여러 개를 선택할 수 있습니다."
              }
            />

            {nothingLeft && (
              <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3.5 text-sm leading-relaxed text-amber-900">
                <p className="font-bold">기한 안에 성적이 나오는 시험이 없습니다</p>
                {/* 내용이 다른 두 안내를 흰 칸으로 나눈다: 점수가 이미 있는 경우, 기한을 넘기는 경우 */}
                <div className="mt-2.5 rounded-xl bg-white/80 px-3 py-2.5">
                  <p className="font-semibold">이미 기준 점수가 있다면</p>
                  <p className="mt-0.5 text-slate-700">
                    지금 바로 인증 신청하세요.
                    <br />
                    학사행정 &gt; 외국어능력졸업인증신청
                  </p>
                </div>
                {/* 국제어학원 안내: 기한이 지나도 인증은 된다. 졸업 가능 여부는 학과 사무실에 연락한다. */}
                <div className="mt-2 rounded-xl bg-white/80 px-3 py-2.5">
                  <p className="font-semibold">기한이 지나도 인증은 가능합니다</p>
                  <p className="mt-0.5 text-slate-700">
                    국제어학원(031-750-5646)에 문의하세요.
                    <br />
                    졸업 반영은 학과 사무실에 확인하세요.
                  </p>
                </div>
                <OutLink href={CRITERIA_SOURCE.url} className="mt-2" />
              </div>
            )}

            {EXAM_GROUPS.map((g) => {
              const groupPlans = plans.filter((p) => p.exam.group === g.id);
              const picked = groupPlans.filter((p) => selected.includes(p.exam.id)).length;
              const open = openGroup === g.id;
              // 일정이 아직 없는 시험(HSK 등)은 보여 주지 않는다. 일정이 승인되면 저절로 나타난다.
              const pickable = groupPlans.filter((p) => !p.noSchedule && p.feasible.length > 0);
              // 일정은 있지만 지금 맞는 회차가 없는 시험은 아래에 작게 모은다.
              const rest = groupPlans.filter((p) => !p.noSchedule && p.feasible.length === 0);
              const sources = [
                ...new Set(pickable.map((p) => p.exam.scheduleSource).filter((x): x is string => !!x)),
              ];
              const word = g.id === "mock" ? "신청" : "접수";
              // 매일 자동 점검이 이 묶음의 공지를 마지막으로 읽은 시각 (학교 공지와 주관사 사이트를 따로 센다)
              const checked = checkedLabel(
                g.id === "mock" ? schedule?.checked?.school : schedule?.checked?.official,
              );
              return (
                <div key={g.id} className="rounded-2xl border border-slate-200">
                  <GroupHeader
                    title={g.title}
                    summary={g.summary}
                    picked={picked}
                    open={open}
                    onClick={() => setOpenGroup(open ? null : g.id)}
                  />
                  {open && (
                    <div className="flex flex-col gap-2.5 border-t border-slate-200 p-3">
                      {pickable.map((p) => {
                        const on = selected.includes(p.exam.id);
                        const rec = p.recommended;
                        // 접수 마감이 7일 이하로 남으면 빨갛게 보여 준다.
                        const soon = rec !== null && diffDays(today, rec.registrationDeadline) <= 7;
                        // 응시료를 날짜와 같은 줄에 붙여도 되는 경우: 시험 기간만 짧게 쓰는 줄
                        // 기한이 없거나 먼 학생에게는 가장 가까운 회차 하나가 아니라 시험 기간을 보여 준다.
                        const showRange =
                          !p.rolling && (!hasDeadline || farTerm) && p.feasible.length > 1;
                        const feeInline = showRange;
                        return (
                          <button
                            key={p.exam.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggle(p.exam.id)}
                            className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                              on ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"
                            }`}
                          >
                            <CheckMark on={on} />
                            <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                                <span className="whitespace-nowrap font-bold text-slate-900">
                                  {p.exam.name}
                                </span>
                                {row && (
                                  <span className="whitespace-nowrap text-sm font-semibold text-blue-800">
                                    {criterionFor(row, p.exam)}
                                  </span>
                                )}
                              </span>
                              <span
                                className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                                  p.rolling
                                    ? "bg-blue-100 text-blue-800"
                                    : "bg-emerald-100 text-emerald-800"
                                }`}
                              >
                                {planBadge(p, hasDeadline)}
                              </span>
                            </div>
                            {rec && (
                              <p className="mt-1 text-[13px] text-slate-600">
                                {p.rolling ? (
                                  p.last ? (
                                    <>응시 기한 {formatDate(p.last.testDate)}</>
                                  ) : (
                                    <>원하는 날짜에 응시</>
                                  )
                                ) : showRange ? (
                                  // 시험이 언제부터 언제까지 있는지. 기한이 있으면 feasible 이
                                  // 권장일까지 성적이 나오는 회차뿐이라, 끝 날짜가 마지막 기회다.
                                  <>
                                    {/* 해를 넘기는 일정이 많아, 양쪽 모두 연도가 붙은 같은 형식으로 쓴다.
                                        물결표 양옆을 띄우면 360px 폰에서 응시료가 다음 줄로 넘어간다. */}
                                    시험 일정 {formatDateShortYear(p.feasible[0].testDate)}~
                                    {formatDateShortYear(p.feasible[p.feasible.length - 1].testDate)}
                                  </>
                                ) : (
                                  <>
                                    <span className={soon ? "font-semibold text-red-600" : ""}>
                                      {word} 마감 {formatDate(rec.registrationDeadline)}
                                    </span>{" "}
                                    · 시험 {formatDate(rec.testDate)}
                                  </>
                                )}
                                {p.exam.fee &&
                                  (feeInline ? (
                                    ` · ${p.exam.fee}`
                                  ) : (
                                    // 마감일과 시험일을 같이 쓰는 줄은 응시료까지 넣으면 넘쳐서, 줄을 따로 준다.
                                    <span className="block">응시료 {p.exam.fee}</span>
                                  ))}
                              </p>
                            )}
                            {p.exam.id === "toefl" && (
                              <p className="mt-1 text-xs text-amber-800">
                                2026년 1월 점수 체계 변경 · 국제어학원 확인 필요
                              </p>
                            )}
                            </div>
                          </button>
                        );
                      })}
                      {farTerm && g.id === "mock" && pickable.length > 0 && (
                        <p className="px-1 text-xs text-slate-500">1학기·여름방학 일정은 공지 전</p>
                      )}
                      {pickable.length === 0 && rest.length === 0 && (
                        <p className="px-1 py-2 text-sm text-slate-500">
                          현재 안내할 수 있는 일정이 없습니다.
                        </p>
                      )}
                      {rest.length > 0 && (
                        <div className="mt-1">
                          <p className="px-1 text-xs font-semibold text-slate-500">현재 선택할 수 없는 시험</p>
                          <div className="mt-1.5 divide-y divide-slate-200 rounded-xl bg-slate-50 px-3.5 text-sm">
                            {rest.map((p) => (
                              <div
                                key={p.exam.id}
                                className="flex items-center justify-between gap-2 py-2.5"
                              >
                                <span className="min-w-0 text-slate-500">
                                  <span className="font-semibold">{p.exam.name}</span>
                                  {row && (
                                    <span className="ml-2 whitespace-nowrap text-xs">
                                      {criterionFor(row, p.exam)}
                                    </span>
                                  )}
                                </span>
                                <span className="shrink-0 text-xs text-slate-500">
                                  {planBadge(p, hasDeadline)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {sources.length > 0 && (
                        <p className="px-1 text-xs text-slate-500">
                          {sources.join(" / ")}
                          {checked && <span className="block">마지막 자동 확인 {checked}</span>}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="rounded-2xl border border-slate-200">
              <GroupHeader
                title="대체프로그램"
                summary="시험 대신 수업 40시간 · 30만 원"
                pill={
                  altProgram ? (
                    <DdayPill today={today} date={altProgram.applyTo} prefix="접수" />
                  ) : undefined
                }
                picked={altChosen ? 1 : 0}
                open={openGroup === "alt"}
                onClick={() => setOpenGroup(openGroup === "alt" ? null : "alt")}
              />
              {openGroup === "alt" && (
                <div className="flex flex-col gap-3 border-t border-slate-200 p-3 text-sm">
                  {!altAllowed && (
                    <p className="rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
                      1·2학년은 신청 대상이 아닙니다.
                      <br />
                      3학년부터 신청할 수 있습니다.
                    </p>
                  )}
                  {altProgram ? (
                    <button
                      type="button"
                      aria-pressed={altChosen}
                      disabled={!altAllowed}
                      onClick={() => toggle(ALT_ID)}
                      className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition disabled:opacity-50 ${
                        altChosen ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"
                      }`}
                    >
                      <CheckMark on={altChosen} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-bold text-slate-900">{altProgram.title}</span>
                        <span className="mt-1 block text-[13px] text-slate-600">
                          접수 {formatDate(altProgram.applyTo)}까지 · 수업{" "}
                          {formatDate(altProgram.classFrom)}~{formatDate(altProgram.classTo)}
                        </span>
                        {altProgram.note && (
                          <span className="mt-1 block whitespace-pre-line text-[13px] font-semibold text-blue-800">
                            {altProgram.note}
                          </span>
                        )}
                        {farTerm && (
                          <span className="mt-1 block text-xs text-slate-500">
                            1학기·여름방학 과정은 공지 전
                          </span>
                        )}
                      </span>
                    </button>
                  ) : (
                    <p className="rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
                      {altClosed
                        ? hasDeadline
                          ? `${label}에 맞는 과정은 접수가 끝났습니다.`
                          : "이번 과정은 접수가 끝났습니다."
                        : hasDeadline
                          ? `${label}에 맞는 일정은 아직 공지되지 않았습니다.`
                          : "현재 접수할 수 있는 과정이 없습니다."}
                      <br />
                      {ALT_PROGRAM_COMMON.frequency} 열립니다.
                    </p>
                  )}
                  <dl className="grid grid-cols-[4.25rem_1fr] gap-x-3 gap-y-2 px-1 leading-relaxed">
                    <dt className="text-slate-500">대상</dt>
                    <dd className="text-slate-800">{ALT_PROGRAM_COMMON.target}</dd>
                    <dt className="text-slate-500">이수 조건</dt>
                    <dd className="text-slate-800">{ALT_PROGRAM_COMMON.pass}</dd>
                    <dt className="text-slate-500">신청</dt>
                    <dd className="text-slate-800">{ALT_PROGRAM_COMMON.howToApply}</dd>
                    <dt className="text-slate-500">수강료</dt>
                    <dd className="text-slate-800">
                      {ALT_PROGRAM_COMMON.fee}
                      {altProgram?.payBy ? ` · ${formatDate(altProgram.payBy)}까지 입금` : ""}
                    </dd>
                    <dd className="col-start-2 mt-3">
                      <OutLink href={altProgram ? altProgram.sourceUrl : ALT_PROGRAM_COMMON.pageUrl} />
                    </dd>
                  </dl>
                </div>
              )}
            </div>

            <NavButtons
              onBack={() => setStep("criteria")}
              onNext={() => setStep("plan")}
              nextLabel={
                chosenNames.length > 0
                  ? `내 일정 만들기 (${chosenNames.length}개)`
                  : "인증 방법을 선택해 주세요"
              }
              nextDisabled={chosenNames.length === 0}
            />
          </section>
        )}

        {step === "plan" && today && termId && (
          <section className="flex flex-col gap-5">
            <Title
              title="내 외국어졸업인증 일정"
              sub={
                hasDeadline
                  ? "시험 날짜를 기준으로 계산한 일정입니다."
                  : "시험 날짜를 기준으로 계산한 일정입니다.\n미리 인증해 둘 수 있습니다. (인증 후 철회 불가)"
              }
            />
            {chosenPlans.map((p) => (
              <Timeline
                key={p.exam.id}
                plan={p}
                today={today}
                note={planNote(p, hasDeadline)}
                hasDeadline={hasDeadline}
                items={timelineItems(p, termId, row ? criterionFor(row, p.exam) : null)}
                onPick={(round) => setChoices((prev) => ({ ...prev, [p.exam.id]: round }))}
                onSave={() => saveImage(p.exam.id)}
              />
            ))}
            {altChosen && altProgram && (
              <AltTimeline program={altProgram} today={today} onSave={() => saveImage(ALT_ID)} />
            )}
            {chosenNames.length === 0 && (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                선택한 인증 방법의 일정을 현재 안내할 수 없습니다.
                <br />
                이전 화면에서 다시 선택해 주세요.
              </p>
            )}
            {imageError && (
              <p className="text-sm text-red-700">
                이미지를 만들지 못했습니다.
                <br />
                화면을 캡처해 저장해 주세요.
              </p>
            )}
            {chosenNames.length > 0 && <CertCheck />}
            <Notice />
            <NavButtons
              onBack={() => setStep("exams")}
              onNext={() => setStep("notify")}
              nextLabel="마감 알림 받기"
              nextDisabled={chosenNames.length === 0}
            />
          </section>
        )}

        {step === "notify" && (
          <section className="flex flex-col gap-7">
            <Title title="마감 알림 받기" sub="알림 받을 일정과 방법을 선택해 주세요." />

            {picks.length === 0 ? (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900">
                알릴 날짜가 없습니다.
                <br />
                수시 응시는 정해진 마감 날짜가 없습니다.
              </p>
            ) : picks.length > 1 ? (
              <Field label="알림 받을 일정">
                <div className="flex flex-col gap-2">
                  {picks.map((x) => {
                    const on = !muted.includes(x.id);
                    return (
                      <PickRow
                        key={x.id}
                        on={on}
                        title={x.name}
                        onClick={() =>
                          setMuted((prev) => (on ? [...prev, x.id] : prev.filter((id) => id !== x.id)))
                        }
                      />
                    );
                  })}
                </div>
              </Field>
            ) : (
              <p className="text-sm text-slate-600">
                알림 받을 일정:{" "}
                <span className="font-semibold text-slate-900">{picks[0].name}</span>
              </p>
            )}
            {picks.length > 0 && noAlertPlans.length > 0 && (
              <p className="-mt-4 text-xs leading-relaxed text-slate-500">
                {noAlertPlans.map((p) => p.exam.name).join(", ")}: 수시 응시는 정해진 마감 날짜가
                없어 알림에서 빠집니다.
              </p>
            )}

            <Field label="알림 받는 방법 (중복 선택 가능)">
              <div className="flex flex-col gap-2">
                <PickRow
                  on={channels.calendar}
                  title="캘린더에 저장 (휴대폰 권장)"
                  body="마감과 성적 발표 날짜를 내 캘린더에 추가합니다."
                  onClick={() => setChannels((c) => ({ ...c, calendar: !c.calendar }))}
                />
                <PickRow
                  on={channels.mail}
                  title="메일로 받기"
                  body="마감 3일 전 · 당일, 성적 발표일에 메일을 받습니다."
                  onClick={() => setChannels((c) => ({ ...c, mail: !c.mail }))}
                />
              </div>
            </Field>

            <NavButtons
              onBack={() => setStep("plan")}
              onNext={() => setStep("send")}
              nextLabel={
                picks.length === 0
                  ? "알릴 일정이 없습니다"
                  : alertNames.length === 0
                    ? "일정을 선택해 주세요"
                  : !channels.calendar && !channels.mail
                    ? "방법을 선택해 주세요"
                    : "다음"
              }
              nextDisabled={alertNames.length === 0 || (!channels.calendar && !channels.mail)}
            />
          </section>
        )}

        {step === "send" && today && (
          <section className="flex flex-col gap-5">
            <Title title="알림 등록" sub={`알림 받을 일정: ${alertNames.join(", ")}`} />

            {channels.calendar && (
              <CalendarBox
                events={calEvents}
                today={today}
                backQuery={
                  year !== null && termId
                    ? pickedToQuery({ grade, year, dept, termId, selected, choices })
                    : ""
                }
                onUse={logCalendar}
                onOpenOutside={openOutside}
              />
            )}

            {channels.mail && (
              <div className="rounded-2xl border border-slate-200 p-4">
                <h3 className="text-base font-bold text-slate-900">메일로 받기</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">
                  마감 3일 전 · 당일, 성적 발표일에 메일을 보냅니다.
                </p>
                {notify.status === "done" ? (
                  <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm leading-relaxed text-emerald-900">
                    <p className="text-base font-bold">알림을 등록했습니다.</p>
                    {notify.link ? (
                      <>
                        <p className="mt-1">메일 발송 설정 전이므로 내 일정 링크를 화면에 표시합니다.</p>
                        <a
                          href={notify.link}
                          className="mt-3 block rounded-xl bg-emerald-700 px-4 py-3 text-center text-base font-bold text-white"
                        >
                          내 일정 열기
                        </a>
                      </>
                    ) : (
                      <p className="mt-1">
                        <span className="font-semibold">{email}</span> 주소로 내 일정 링크를 보냈습니다.
                        <br />
                        메일이 보이지 않으면 스팸함을 확인해 주세요.
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="mt-3 flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="email"
                        autoComplete="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={emailId}
                        onChange={(e) => typeEmailId(e.target.value)}
                        placeholder="아이디"
                        aria-label="이메일 아이디"
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-3 text-base"
                      />
                      <span className="text-slate-500">@</span>
                      <select
                        value={emailDomain}
                        onChange={(e) => setEmailDomain(e.target.value)}
                        aria-label="이메일 주소 뒷부분"
                        className={`min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-2 py-3 text-base ${
                          emailDomain === "" ? "text-slate-400" : "text-slate-900"
                        }`}
                      >
                        <option value="">선택</option>
                        {MAIL_DOMAINS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                        <option value={CUSTOM_DOMAIN}>직접 입력</option>
                      </select>
                    </div>
                    {emailDomain === CUSTOM_DOMAIN && (
                      <input
                        type="text"
                        inputMode="url"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={emailCustom}
                        onChange={(e) => setEmailCustom(e.target.value.replace(/^@/, ""))}
                        placeholder="example.com"
                        aria-label="이메일 주소 뒷부분 직접 입력"
                        className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-3 text-base"
                      />
                    )}
                    <p className="mt-2 text-xs text-slate-500">이메일은 알림 발송에만 사용합니다.</p>
                    {notify.status === "error" && (
                      <p className="mt-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
                        {notify.message}
                      </p>
                    )}
                    <div className="mt-3">
                      <PrimaryButton
                        onClick={subscribe}
                        disabled={notify.status === "sending" || email === ""}
                      >
                        {notify.status === "sending" ? "등록하는 중…" : "메일 알림 등록"}
                      </PrimaryButton>
                    </div>
                  </>
                )}
              </div>
            )}

            <NavButtons onBack={() => setStep("notify")} onRestart={restart} />
          </section>
        )}
      </main>

      {toast && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-6 z-40 mx-auto w-fit max-w-[90%] rounded-full bg-slate-900 px-4 py-2.5 text-center text-sm font-semibold text-white shadow-lg"
        >
          {toast}
        </div>
      )}

      {imageView && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="일정표 이미지"
          className="fixed inset-0 z-50 flex flex-col bg-slate-900/80"
        >
          <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="rounded-xl bg-white px-4 py-3 text-sm font-semibold leading-relaxed text-slate-900">
              {imageView.kakao ? (
                <>
                  카카오톡 안에서는 이미지가 저장되지 않을 수 있습니다.
                  <span className="block font-normal text-slate-600">
                    아래 &lsquo;다른 브라우저로 열기&rsquo;를 누르면 같은 일정이 열려 바로 저장할 수 있습니다.
                  </span>
                </>
              ) : (
                <>
                  이미지를 길게 눌러 저장해 주세요.
                  {imageView.canShare && (
                    <span className="block font-normal text-slate-600">
                      아래 버튼으로 사진첩에 저장하거나 공유할 수도 있습니다.
                    </span>
                  )}
                  {imageView.inApp && !imageView.canShare && (
                    <span className="block font-normal text-slate-600">
                      저장되지 않으면 메뉴에서 &lsquo;다른 브라우저로 열기&rsquo;를 선택해 주세요.
                    </span>
                  )}
                </>
              )}
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageView.img.dataUrl}
              alt="내 외국어졸업인증 일정표"
              className="w-full rounded-xl bg-white"
            />
          </div>
          <div className="mx-auto flex w-full max-w-md gap-2 bg-white p-4">
            <button
              type="button"
              onClick={() => setImageView(null)}
              className={`rounded-xl border border-slate-300 px-4 py-3.5 text-base font-semibold text-slate-700 ${
                imageView.kakao || imageView.canShare || imageView.canDownload ? "" : "flex-1"
              }`}
            >
              닫기
            </button>
            {imageView.kakao ? (
              <button
                type="button"
                onClick={openOutside}
                className="flex-1 rounded-xl bg-blue-700 px-4 py-3.5 text-base font-bold text-white"
              >
                다른 브라우저로 열기
              </button>
            ) : imageView.canShare ? (
              <button
                type="button"
                onClick={() => shareImage(imageView.img)}
                className="flex-1 rounded-xl bg-blue-700 px-4 py-3.5 text-base font-bold text-white"
              >
                저장·공유
              </button>
            ) : imageView.canDownload ? (
              <button
                type="button"
                onClick={() => downloadImage(imageView.img)}
                className="flex-1 rounded-xl bg-blue-700 px-4 py-3.5 text-base font-bold text-white"
              >
                파일로 받기
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function Progress({ step }: { step: Step }) {
  const idx = STEP_ORDER.indexOf(step);
  return (
    <div className="flex gap-1.5 px-5 pt-4" aria-label={`${idx + 1}단계: ${STEP_LABEL[step]}`}>
      {STEP_ORDER.map((s, i) => (
        <div
          key={s}
          className={`h-1.5 flex-1 rounded-full ${i <= idx ? "bg-blue-600" : "bg-slate-200"}`}
        />
      ))}
    </div>
  );
}

/** 펼침 표시. 열리면 위를 향한다. */
function Chevron({ open, className = "" }: { open: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={`h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""} ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 7.5l5 5 5-5" />
    </svg>
  );
}

const PILL_TONE: Record<DdayTone, string> = {
  red: "bg-red-100 text-red-700",
  orange: "bg-orange-100 text-orange-800",
  blue: "bg-blue-100 text-blue-800",
  past: "bg-slate-100 text-slate-500",
};

function Pill({ tone, children }: { tone: DdayTone; children: React.ReactNode }) {
  return (
    <span
      className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${PILL_TONE[tone]}`}
    >
      {children}
    </span>
  );
}

/** 디데이 알약. 7일 이하는 빨강, 14일 이하는 주황, 그보다 멀면 파랑. */
export function DdayPill({ today, date, prefix }: { today: string; date: string; prefix?: string }) {
  const d = ddayInfo(today, date);
  return (
    <Pill tone={d.tone}>
      {prefix ? `${prefix} ` : ""}
      {d.text}
    </Pill>
  );
}

/** 바깥 페이지로 가는 링크. 줄 전체를 누를 수 있다. */
function OutLink({
  href,
  label = "학교 공지 바로가기",
  className = "",
}: {
  href: string;
  label?: string;
  className?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`block py-2 text-sm font-semibold text-blue-700 ${className}`}
    >
      {label} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** 고를 수 있는 카드의 체크 표시. 고르면 파란 바탕에 흰 체크가 된다. */
function CheckMark({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
        on ? "border-blue-600 bg-blue-600" : "border-slate-300 bg-white"
      }`}
    >
      {on && (
        <svg
          viewBox="0 0 20 20"
          className="h-3.5 w-3.5"
          fill="none"
          stroke="#fff"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 10.5l3.5 3.5L15 7" />
        </svg>
      )}
    </span>
  );
}

/** 체크해서 고르는 한 줄 (알림 받을 일정, 알림 받는 방법) */
function PickRow({
  on,
  title,
  body,
  onClick,
}: {
  on: boolean;
  title: string;
  body?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
        on ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"
      }`}
    >
      <CheckMark on={on} />
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-slate-900">{title}</span>
        {body && <span className="mt-0.5 block text-[13px] text-slate-600">{body}</span>}
      </span>
    </button>
  );
}

/** 캘린더에 저장: 넣을 일정을 고르고, 캘린더 파일 하나로 한 번에 받는다. */
function CalendarBox({
  events,
  today,
  backQuery,
  onUse,
  onOpenOutside,
}: {
  events: CalEvent[];
  today: string;
  /** 같은 일정을 다시 여는 주소의 물음표 뒷부분 */
  backQuery: string;
  /** 버튼을 누를 때 (사용 기록용) */
  onUse: () => void;
  onOpenOutside: () => void;
}) {
  // 체크를 뺀 일정. 처음에는 모두 넣는다.
  const [off, setOff] = useState<string[]>([]);
  const keyOf = (ev: CalEvent) => `${ev.title}:${ev.date}`;
  const picked = events.filter((ev) => !off.includes(keyOf(ev)));
  return (
    <div className="rounded-2xl border border-slate-200 p-4">
      <h3 className="text-base font-bold text-slate-900">캘린더에 저장</h3>
      {events.length === 0 ? (
        <p className="mt-1 text-sm leading-relaxed text-slate-600">
          캘린더에 추가할 날짜가 없습니다.
          <br />
          수시 응시는 정해진 마감 날짜가 없습니다.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-slate-600">저장할 일정을 선택해 주세요.</p>
          <div className="mt-3 flex flex-col gap-2">
            {events.map((ev) => {
              const key = keyOf(ev);
              const on = !off.includes(key);
              return (
                <PickRow
                  key={key}
                  on={on}
                  title={ev.title}
                  body={`${showDate(today, ev.date)} 오전 9시`}
                  onClick={() =>
                    setOff((prev) => (on ? [...prev, key] : prev.filter((k) => k !== key)))
                  }
                />
              );
            })}
          </div>
          {picked.length > 0 ? (
            <a
              href={icsHref(picked, backQuery)}
              onClick={onUse}
              className="mt-3 block rounded-xl bg-blue-700 px-4 py-3.5 text-center text-base font-bold text-white"
            >
              선택한 일정 캘린더에 추가 ({picked.length}개)
            </a>
          ) : (
            <span className="mt-3 block rounded-xl bg-slate-300 px-4 py-3.5 text-center text-base font-bold text-white">
              일정을 선택해 주세요
            </span>
          )}
          <p className="mt-2 text-xs text-slate-500">3일 전과 당일에 캘린더 알림이 울립니다.</p>
          {isKakaoTalk() && (
            <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900">
              카카오톡 안에서는 캘린더 파일이 열리지 않을 수 있습니다.
              <button
                type="button"
                onClick={onOpenOutside}
                className="mt-1 block font-bold underline underline-offset-2"
              >
                다른 브라우저로 열기
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}

function GroupHeader({
  title,
  summary,
  pill,
  picked,
  open,
  onClick,
}: {
  title: string;
  summary: string;
  /** 제목 옆에 붙는 알약 (접수 디데이 등) */
  pill?: React.ReactNode;
  picked: number;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className="flex w-full items-center gap-3 p-4 text-left"
    >
      <span className="flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-bold text-slate-900">{title}</span>
          {pill}
          {picked > 0 && (
            <span className="rounded-full bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white">
              {picked}개 선택
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-sm text-slate-600">{summary}</span>
      </span>
      <Chevron open={open} className="text-slate-400" />
    </button>
  );
}

/** 일정표의 줄들. 가장 가까운 다음 일정에만 디데이를 붙이고, 지난 줄은 흐리게 한다. */
function TimelineList({ items, today }: { items: TimelineItem[]; today: string }) {
  return (
    <ol className="mt-5 flex flex-col">
      {items.map((it, i) => {
        const pill = timelinePill(items, today, i);
        const past = pill?.tone === "past";
        const last = i === items.length - 1;
        return (
          <li key={it.label} className="flex gap-4">
            <div className="flex flex-col items-center">
              <span
                className={`mt-1 h-3.5 w-3.5 rounded-full border-2 ${
                  past
                    ? "border-slate-300 bg-slate-300"
                    : it.accent
                      ? "border-blue-600 bg-blue-600"
                      : "border-blue-600 bg-white"
                }`}
              />
              {!last && <span className="w-0.5 flex-1 bg-slate-200" />}
            </div>
            <div className={`flex-1 ${last ? "" : "pb-5"}`}>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`font-semibold ${
                    past ? "text-slate-400" : it.accent ? "text-blue-800" : "text-slate-900"
                  }`}
                >
                  {it.label}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span
                    className={`text-sm tabular-nums ${
                      past ? "text-slate-400" : "font-semibold text-slate-800"
                    }`}
                  >
                    {showDate(today, it.date)}
                    {it.dateSuffix ?? ""}
                  </span>
                  {pill && <Pill tone={pill.tone}>{pill.text}</Pill>}
                </span>
              </div>
              {it.hint && (
                <p className="mt-0.5 whitespace-pre-line text-xs text-slate-500">{it.hint}</p>
              )}
              {it.link && !past && (
                <OutLink href={it.link.url} label={it.link.label} className="!py-1.5" />
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Timeline({
  plan,
  today,
  note,
  hasDeadline,
  items,
  onPick,
  onSave,
}: {
  plan: ExamPlan;
  today: string;
  note: string;
  /** 인증 기한이 있는 학생인지. 있을 때만 회차 목록에 "마지막 기회"를 붙인다. */
  hasDeadline: boolean;
  items: TimelineItem[];
  /** 주면 "다른 시험 날짜 보기"가 나온다. 고른 회차 이름을 받는다. */
  onPick?: (round: string) => void;
  /** 주면 이 일정표만 이미지로 저장하는 버튼이 나온다. */
  onSave?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const mock = plan.exam.group === "mock";
  const canPick = onPick !== undefined && !plan.rolling && plan.feasible.length > 1;
  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-lg font-bold text-slate-900">{plan.exam.name}</h3>
        {onSave && <SaveImageButton onClick={onSave} />}
      </div>
      <p className="mt-1 text-sm text-slate-600">{note}</p>
      {canPick && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="flex w-full items-center justify-between rounded-xl bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800"
          >
            다른 시험 날짜 보기
            <Chevron open={open} />
          </button>
          {open && (
            <ul
              className="mt-2 flex max-h-80 flex-col gap-2 overflow-y-auto"
              aria-label={`${plan.exam.name} 회차 고르기`}
            >
              {plan.feasible.map((s, i) => {
                const on = s === plan.recommended;
                // 기한이 없거나 뒤 회차가 아직 공지 전이면 맨 끝 회차가 마지막 기회는 아니다.
                const lastChance =
                  hasDeadline && !plan.notAnnounced && i === plan.feasible.length - 1;
                const tag = i === 0 ? "가장 빠름" : lastChance ? "마지막 기회" : null;
                const round = roundLabel(s.round);
                return (
                  <li key={s.round}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        onPick?.(s.round);
                        setOpen(false);
                      }}
                      className={`w-full rounded-xl border px-4 py-2.5 text-left ${
                        on ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"
                      }`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {on ? "✓ " : ""}
                          시험일 {formatDate(s.testDate)}
                          {s.altTestDate ? `·${formatDate(s.altTestDate)}` : ""}
                        </span>
                        {tag && (
                          <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">
                            {tag}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-600">
                        {round ? `${round} · ` : ""}
                        {mock ? "신청" : "접수"} 마감 {formatDate(s.registrationDeadline)} · 성적{" "}
                        {formatDate(s.scoreReleaseDate)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <TimelineList items={items} today={today} />
    </div>
  );
}

function SaveImageButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 rounded-lg border border-blue-700 px-2.5 py-1.5 text-xs font-bold text-blue-800"
    >
      이미지로 저장
    </button>
  );
}

/** 대체프로그램 일정표 */
export function AltTimeline({
  program,
  today,
  onSave,
}: {
  program: AltProgram;
  today: string;
  /** 주면 이 일정표만 이미지로 저장하는 버튼이 나온다. */
  onSave?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-lg font-bold text-slate-900">대체프로그램</h3>
        {onSave && <SaveImageButton onClick={onSave} />}
      </div>
      <p className="mt-1 text-sm text-slate-600">{ALT_NOTE}</p>
      <TimelineList items={altTimelineItems(program)} today={today} />
    </div>
  );
}

/** 인증됐는지 확인하는 방법. 신청하고 끝난 줄 알고 확인을 건너뛰지 않게 일정 아래에 둔다. */
export function CertCheck() {
  return (
    <div className="rounded-2xl border border-slate-200 px-5 py-4 text-sm leading-relaxed">
      <p className="font-semibold text-slate-800">인증됐는지 확인하기</p>
      <p className="mt-1 whitespace-pre-line text-slate-600">{CERT_CHECK.join("\n")}</p>
    </div>
  );
}

export function Notice({ compact }: { compact?: boolean }) {
  return (
    <div
      className={`rounded-2xl border-2 border-amber-400 bg-amber-50 text-amber-900 ${
        compact ? "px-3.5 py-2.5 text-[13px] leading-snug" : "px-4 py-3 text-sm leading-relaxed"
      }`}
    >
      <strong className="block font-bold">기준 점수와 시험 일정은 실제와 다를 수 있습니다.</strong>
      <span className="mt-1 block">
        최종 기준은 학교 공지에서 확인하세요.
      </span>
    </div>
  );
}

function Title({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h2 className="text-2xl font-bold text-slate-900">{title}</h2>
      {sub && (
        <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-600">{sub}</p>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-3 text-base font-bold text-slate-900">{label}</p>
      {children}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3.5 py-2 text-sm transition ${
        active
          ? "border-blue-600 bg-blue-600 font-semibold text-white"
          : "border-slate-300 bg-white text-slate-700"
      }`}
    >
      {children}
    </button>
  );
}

function Feature({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <li className="flex items-center gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
        {n}
      </span>
      <span className="leading-snug">
        <span className="block font-semibold text-slate-900">{title}</span>
        <span className="text-slate-600">{body}</span>
      </span>
    </li>
  );
}

function Row({
  label,
  value,
  tight,
  dark,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  /** 줄 간격을 좁힌다 (줄이 많은 표에서) */
  tight?: boolean;
  /** 왼쪽 이름을 회색이 아닌 검정으로 쓴다 */
  dark?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between gap-3 ${tight ? "py-2" : "py-2.5"}`}>
      <span className={dark ? "text-slate-900" : "text-slate-500"}>{label}</span>
      <span className="font-semibold text-slate-900">{value}</span>
    </div>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full rounded-xl bg-blue-700 px-4 py-3.5 text-base font-bold text-white transition disabled:bg-slate-300"
    >
      {children}
    </button>
  );
}

function NavButtons({
  onBack,
  onNext,
  nextLabel,
  nextDisabled,
  onRestart,
}: {
  onBack: () => void;
  onNext?: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  /** 주면 "이전" 옆에 "처음으로 돌아가기"가 나온다 (마지막 단계). */
  onRestart?: () => void;
}) {
  return (
    <div className="flex gap-3">
      <button
        type="button"
        onClick={onBack}
        className="rounded-xl border border-slate-300 px-4 py-3.5 text-base font-semibold text-slate-700"
      >
        이전
      </button>
      {onNext && (
        <div className="flex-1">
          <PrimaryButton onClick={onNext} disabled={nextDisabled}>
            {nextLabel}
          </PrimaryButton>
        </div>
      )}
      {onRestart && (
        <button
          type="button"
          onClick={onRestart}
          className="flex-1 rounded-xl border border-slate-300 px-4 py-3.5 text-base font-semibold text-slate-700"
        >
          처음으로 돌아가기
        </button>
      )}
    </div>
  );
}
