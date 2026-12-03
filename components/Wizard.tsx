"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ScheduleData } from "@/lib/db";
import { suggestEmail } from "@/lib/emailTypo";
import {
  ADMISSION_YEARS,
  ALT_ID,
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
  isKakaoTalk,
  isMobileDevice,
  makeScheduleImage,
  shareImage,
  type MadeImage,
} from "@/lib/exportImage";
import type { Choices } from "@/lib/progress";
import {
  ALT_NOTE,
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

type Step = "start" | "input" | "criteria" | "exams" | "plan" | "notify";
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

const STEP_ORDER: Step[] = ["input", "criteria", "exams", "plan", "notify"];
const STEP_LABEL: Record<Step, string> = {
  start: "시작",
  input: "정보 입력",
  criteria: "내 기준",
  exams: "인증 방법",
  plan: "내 일정",
  notify: "알림 등록",
};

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
  return { year, dept, termId, selected, choices };
}

export default function Wizard() {
  const [step, setStep] = useState<Step>("start");
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  // 졸업 시기는 학생이 직접 고를 때까지 비워 둔다.
  const [termId, setTermId] = useState<string | null>(null);
  // 고른 인증 방법: 시험 id 와, 대체프로그램을 넣었으면 ALT_ID
  const [selected, setSelected] = useState<string[]>([]);
  const [openGroup, setOpenGroup] = useState<OpenGroup>(null);
  // 오늘 날짜는 버튼을 누르는 순간에 정한다 (렌더 중에 시계를 읽지 않는다).
  const [today, setToday] = useState<string | null>(null);

  // 졸업 시기 선택지는 오늘 날짜로 계산한다. 해가 바뀌면 저절로 다음 학기로 넘어간다.
  const terms = useMemo(() => (today ? gradTerms(today) : []), [today]);
  const label = termId && today ? termLabel(termId, today) : "";
  const { certifyBy, applyBy } = deadlines(termId ?? LATER_TERM);
  const hasDeadline = certifyBy !== null && applyBy !== null;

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
  const chosenPlans = plans
    .filter((p) => selected.includes(p.exam.id) && p.recommended)
    .map((p) => applyChoice(p, choices[p.exam.id]));

  const altProgram = today && termId ? altProgramFor(schedule, termId, today) : undefined;
  const altChosen = altProgram !== undefined && selected.includes(ALT_ID);
  const chosenNames = [...chosenPlans.map((p) => p.exam.name), ...(altChosen ? ["대체프로그램"] : [])];

  const canSubmitInput = termId !== null && year !== null && (dept !== null || !hasTable);

  // 다른 브라우저에서 이어 보기: 주소에 담긴 내용이 있으면 바로 내 일정을 연다.
  // (카카오톡 안에서는 이미지가 저장되지 않아, 같은 일정을 바깥 브라우저에서 열어 준다.)
  useEffect(() => {
    const saved = pickedFromQuery(window.location.search);
    if (!saved) return;
    window.history.replaceState(null, "", window.location.pathname);
    queueMicrotask(() => {
      setYear(saved.year);
      setDept(saved.dept);
      setTermId(saved.termId);
      setSelected(saved.selected);
      setChoices(saved.choices);
      setToday(localToday());
      setStep("plan");
    });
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
    setSelected([]);
    setChoices({});
    setOpenGroup(null);
    setEmail("");
    setNotify({ status: "idle" });
    setStep("start");
    window.scrollTo(0, 0);
  }

  const [email, setEmail] = useState("");
  const [notify, setNotify] = useState<NotifyState>({ status: "idle" });
  // 휴대폰에서는 파일 내려받기가 막히는 브라우저가 많아, 만든 이미지를 화면에 띄워 저장하게 한다.
  const [imageView, setImageView] = useState<ImageView | null>(null);
  const [imageError, setImageError] = useState(false);
  const emailFix = suggestEmail(email);

  async function subscribe() {
    if (year === null || !termId) return;
    setNotify({ status: "sending" });
    // 일정표에 보이는 회차를 그대로 기록한다. 접수한 뒤에도 같은 회차를 보여 주기 위해서다.
    const rounds: Choices = {};
    for (const p of chosenPlans) {
      if (!p.rolling && p.recommended) rounds[p.exam.id] = p.recommended.round;
    }
    if (altChosen && altProgram) rounds[ALT_ID] = altProgram.applyTo;
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          year,
          dept,
          termId,
          exams: [...chosenPlans.map((p) => p.exam.id), ...(altChosen ? [ALT_ID] : [])],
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

  async function saveImage() {
    if (!today || year === null || !termId) return;
    setImageError(false);
    const section = (name: string, note: string, items: TimelineItem[]) => ({
      name,
      note,
      items: items.map((it, i) => ({
        label: it.label,
        dateText: showDate(today, it.date),
        pill: timelinePill(items, today, i),
        hint: it.hint,
        accent: it.accent,
      })),
    });
    const img = await makeScheduleImage({
      subtitle: `${year}학번${dept ? ` · ${dept}` : ""} · ${label}`,
      sections: [
        ...chosenPlans.map((p) =>
          section(
            p.exam.name,
            planNote(p, hasDeadline),
            timelineItems(p, termId, row ? criterionFor(row, p.exam) : null),
          ),
        ),
        ...(altChosen && altProgram
          ? [section("대체프로그램", ALT_NOTE, altTimelineItems(altProgram))]
          : []),
      ],
      footer: [
        `${formatDateLong(today)}에 만든 일정입니다. 기준 점수와 시험 일정은 실제와 다를 수 있습니다.`,
        "기준과 마감은 반드시 학교·학과 공지에서 직접 확인하세요.",
      ],
      fileName: `졸업영어내비_내일정_${today}.png`,
    });
    if (!img) {
      setImageError(true);
      return;
    }
    if (isMobileDevice()) {
      const inApp = isInAppBrowser();
      setImageView({
        img,
        canShare: canShareImage(img),
        canDownload: !inApp,
        kakao: isKakaoTalk(),
        inApp,
      });
    } else downloadImage(img);
  }

  /** 카카오톡 안에서: 지금 일정을 그대로 기기의 기본 브라우저에서 연다. */
  function openOutside() {
    if (year === null || !termId) return;
    const url = `${window.location.origin}/?${pickedToQuery({ year, dept, termId, selected, choices })}`;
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
              <p className="text-sm font-semibold text-blue-700">가천대학교 글로벌캠퍼스 영어 졸업인증</p>
              <h1
                className="mt-1.5 font-bold leading-snug text-slate-900"
                style={{ fontSize: "clamp(26px, calc(26px + (100dvh - 600px) * 0.03), 32px)" }}
              >
                졸업사정 전에,
                <br />
                인증을 놓치지 않게
              </h1>
              <p className="mt-2.5 text-[15px] leading-relaxed text-slate-600">
                졸업 시기·학번·학과만 넣으면
                <br />
                내 기준 점수와 인증 일정을 알려드립니다.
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
            <Notice compact />
            <PrimaryButton
              onClick={() => {
                setToday(localToday());
                setStep("input");
              }}
            >
              내 기준 확인하기
            </PrimaryButton>
          </section>
        )}

        {step === "input" && (
          <section className="flex flex-col gap-9">
            <Title title="정보를 입력해 주세요" sub="가입 없이 바로 확인할 수 있습니다." />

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
                  학번을 먼저 선택해 주세요. 학번마다 학과 이름과 기준이 다릅니다.
                </p>
              )}
              {year !== null && !hasTable && (
                <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  {year}학번 기준표는 아직 확보하지 못했습니다. 일정만 먼저 확인할 수 있습니다.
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
                        {year}학번 기준표에 없는 이름입니다. 다른 이름으로 검색해 보세요.
                      </p>
                    )}
                  </div>
                </>
              )}
            </Field>

            <PrimaryButton disabled={!canSubmitInput} onClick={() => setStep("criteria")}>
              내 기준 보기
            </PrimaryButton>
          </section>
        )}

        {step === "criteria" && year !== null && criteria && today && (
          <section className="flex flex-col gap-4">
            <Title
              title="내 졸업인증 기준"
              sub={`${year}학번${dept ? ` · ${dept}` : ""} · ${label}`}
            />

            {!hasDeadline && (
              <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3.5 text-sm leading-relaxed text-blue-900">
                <p className="font-bold">미리 인증해 두면 졸업까지 유지됩니다</p>
                <p className="mt-1">
                  성적은 응시일부터 2년 안에 인증 신청해야 합니다. 성적이 나오면 바로 신청하세요.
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
                  {criteria.status === "unknown" ? criteria.reason : ""} 추측한 값은 안내하지 않습니다.
                  학교 홈페이지의 학번별 기준표나 학과 사무실에서 본인 기준을 확인해 주세요.
                </p>
                <OutLink href={CRITERIA_SOURCE.url} className="mt-1" />
              </div>
            )}

            {hasDeadline && (
              <div className="rounded-2xl border border-slate-200 px-5 py-3 text-sm">
                <Row
                  label="인증 신청 권장일"
                  value={
                    <span className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{formatDate(applyBy)}</span>
                      <DdayPill today={today} date={applyBy} />
                    </span>
                  }
                />
                <Row label="인증 기한" value={formatDate(certifyBy)} />
                <p className="mt-1 pb-1.5 text-xs leading-relaxed text-slate-500">
                  인증은 {formatDate(certifyBy)}까지 끝나야 하고, 처리에 며칠이 걸려 {PROCESSING_DAYS}일 전
                  신청을 권장합니다.
                </p>
              </div>
            )}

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
                  ? `인증 신청 권장일 ${formatDate(applyBy)} 전에 성적이 나오는 회차 기준입니다. 여러 개를 선택할 수 있습니다.`
                  : "지금 신청할 수 있는 회차 기준입니다. 여러 개를 선택할 수 있습니다."
              }
            />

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
                        // 접수 마감이 일주일 안이면 빨갛게 보여 준다.
                        const soon = rec !== null && diffDays(today, rec.registrationDeadline) <= 7;
                        return (
                          <button
                            key={p.exam.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggle(p.exam.id)}
                            className={`rounded-xl border px-3.5 py-3 text-left transition ${
                              on ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"
                            }`}
                          >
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
                                ) : (
                                  <>
                                    시험 {formatDate(rec.testDate)} ·{" "}
                                    <span className={soon ? "font-semibold text-red-600" : ""}>
                                      {word} 마감 {formatDate(rec.registrationDeadline)}
                                    </span>
                                  </>
                                )}
                                {p.exam.fee ? ` · ${p.exam.fee}` : ""}
                              </p>
                            )}
                            {p.exam.id === "toefl" && (
                              <p className="mt-1 text-xs text-amber-800">
                                2026년 1월 점수 체계 변경 · 국제어학원 확인 필요
                              </p>
                            )}
                          </button>
                        );
                      })}
                      {pickable.length === 0 && rest.length === 0 && (
                        <p className="px-1 py-2 text-sm text-slate-500">
                          지금 안내할 수 있는 일정이 없습니다.
                        </p>
                      )}
                      {rest.length > 0 && (
                        <div className="mt-1">
                          <p className="px-1 text-xs font-semibold text-slate-500">지금은 선택할 수 없는 시험</p>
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
                        <p className="px-1 text-xs text-slate-400">{sources.join(" / ")}</p>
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
                  {altProgram ? (
                    <button
                      type="button"
                      aria-pressed={altChosen}
                      onClick={() => toggle(ALT_ID)}
                      className={`rounded-xl border px-3.5 py-3 text-left transition ${
                        altChosen ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"
                      }`}
                    >
                      <span className="block font-bold text-slate-900">{altProgram.title}</span>
                      <span className="mt-1 block text-[13px] text-slate-600">
                        접수 {formatDate(altProgram.applyTo)}까지 · 수업 {formatDate(altProgram.classFrom)}
                        ~{formatDate(altProgram.classTo)}
                      </span>
                    </button>
                  ) : (
                    <p className="rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
                      {hasDeadline
                        ? `${label}에 맞는 일정은 아직 공지되지 않았습니다.`
                        : "지금 접수할 수 있는 과정이 없습니다."}{" "}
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
              title="내 졸업인증 일정"
              sub={
                hasDeadline
                  ? `${label} 인증 기한에서 거꾸로 계산했습니다.`
                  : "지금 신청할 수 있는 가장 가까운 일정입니다. 미리 인증해 두면 졸업까지 유지됩니다."
              }
            />
            {chosenPlans.map((p) => (
              <Timeline
                key={p.exam.id}
                plan={p}
                today={today}
                note={planNote(p, hasDeadline)}
                items={timelineItems(p, termId, row ? criterionFor(row, p.exam) : null)}
                onPick={(round) => setChoices((prev) => ({ ...prev, [p.exam.id]: round }))}
              />
            ))}
            {altChosen && altProgram && <AltTimeline program={altProgram} today={today} />}
            {chosenNames.length === 0 && (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                고른 인증 방법의 일정을 지금은 안내할 수 없습니다. 이전 화면에서 다시 선택해 주세요.
              </p>
            )}
            <button
              type="button"
              onClick={saveImage}
              disabled={chosenNames.length === 0}
              className="w-full rounded-xl border-2 border-blue-700 px-4 py-3.5 text-base font-bold text-blue-800 disabled:border-slate-300 disabled:text-slate-400"
            >
              이미지로 저장
            </button>
            {imageError && (
              <p className="text-sm text-red-700">
                이미지를 만들지 못했습니다. 화면을 캡처해 저장해 주세요.
              </p>
            )}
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
          <section className="flex flex-col gap-5">
            <Title
              title="마감 전에 알려드립니다"
              sub={
                hasDeadline
                  ? "접수 마감과 인증 신청 권장일의 14일 전, 3일 전, 당일에 메일을 보냅니다."
                  : "접수 마감 14일 전, 3일 전, 당일에 메일을 보냅니다. 성적 발표일에도 한 번 알려드립니다."
              }
            />
            {notify.status === "done" ? (
              <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-sm leading-relaxed text-emerald-900">
                <p className="text-base font-bold">알림을 등록했습니다.</p>
                {notify.link ? (
                  <>
                    <p className="mt-1">
                      아직 메일 발송을 설정하기 전이라, 내 일정 링크를 여기에 바로 표시합니다.
                    </p>
                    <a
                      href={notify.link}
                      className="mt-3 block rounded-xl bg-emerald-700 px-4 py-3 text-center text-base font-bold text-white"
                    >
                      내 일정 열기
                    </a>
                  </>
                ) : (
                  <p className="mt-1">
                    <span className="font-semibold">{email.trim()}</span> 주소로 내 일정 링크를 보냈습니다.
                    메일이 안 보이면 스팸함도 확인해 주세요.
                  </p>
                )}
              </div>
            ) : (
              <>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="이메일 주소"
                  aria-label="이메일 주소"
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-base"
                />
                {emailFix && (
                  <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    입력한 주소를 다시 확인해 주세요.
                    <br />
                    <button
                      type="button"
                      onClick={() => setEmail(emailFix)}
                      className="font-bold underline underline-offset-2"
                    >
                      {emailFix}
                    </button>
                    <br />
                    위 주소가 맞다면 눌러서 수정할 수 있습니다.
                  </p>
                )}
                <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-600">
                  <li>알림 받을 일정: {chosenNames.join(", ")}</li>
                  <li>메일로 받은 링크로 내 일정을 다시 열고, 끝낸 단계를 체크할 수 있습니다.</li>
                  <li>이메일은 알림을 보내는 데만 쓰고, 언제든 끌 수 있습니다.</li>
                </ul>
                {notify.status === "error" && (
                  <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{notify.message}</p>
                )}
                <PrimaryButton
                  onClick={subscribe}
                  disabled={notify.status === "sending" || email.trim() === ""}
                >
                  {notify.status === "sending" ? "등록하는 중…" : "알림 받기"}
                </PrimaryButton>
              </>
            )}
            <NavButtons onBack={() => setStep("plan")} />
            <button
              type="button"
              onClick={restart}
              className="w-full rounded-xl border border-slate-300 px-4 py-3.5 text-base font-semibold text-slate-700"
            >
              처음으로 돌아가기
            </button>
          </section>
        )}
      </main>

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
                      저장이 안 되면 메뉴에서 &lsquo;다른 브라우저로 열기&rsquo;를 선택해 주세요.
                    </span>
                  )}
                </>
              )}
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageView.img.dataUrl}
              alt="내 졸업인증 일정표"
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
                  </span>
                  {pill && <Pill tone={pill.tone}>{pill.text}</Pill>}
                </span>
              </div>
              {it.hint && <p className="mt-0.5 text-xs text-slate-500">{it.hint}</p>}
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
  items,
  onPick,
}: {
  plan: ExamPlan;
  today: string;
  note: string;
  items: TimelineItem[];
  /** 주면 "회차 바꾸기"가 나온다. 고른 회차 이름을 받는다. */
  onPick?: (round: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const mock = plan.exam.group === "mock";
  const canPick = onPick !== undefined && !plan.rolling && plan.feasible.length > 1;
  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <h3 className="text-lg font-bold text-slate-900">{plan.exam.name}</h3>
      <p className="mt-1 text-sm text-slate-600">{note}</p>
      {canPick && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="flex w-full items-center justify-between rounded-xl bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800"
          >
            회차 바꾸기
            <Chevron open={open} />
          </button>
          {open && (
            <ul
              className="mt-2 flex max-h-80 flex-col gap-2 overflow-y-auto"
              aria-label={`${plan.exam.name} 회차 고르기`}
            >
              {plan.feasible.map((s, i) => {
                const on = s === plan.recommended;
                const tag =
                  i === 0 ? "가장 빠름" : i === plan.feasible.length - 1 ? "마지막 기회" : null;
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

/** 대체프로그램 일정표 */
export function AltTimeline({ program, today }: { program: AltProgram; today: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <h3 className="text-lg font-bold text-slate-900">대체프로그램</h3>
      <p className="mt-1 text-sm text-slate-600">{ALT_NOTE}</p>
      <TimelineList items={altTimelineItems(program)} today={today} />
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
        최종 기준과 마감은 학교·학과 공지에서 반드시 확인하세요.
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
}: {
  label: string;
  value: React.ReactNode;
  /** 줄 간격을 좁힌다 (줄이 많은 표에서) */
  tight?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between gap-3 ${tight ? "py-2" : "py-2.5"}`}>
      <span className="text-slate-500">{label}</span>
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
}: {
  onBack: () => void;
  onNext?: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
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
    </div>
  );
}
