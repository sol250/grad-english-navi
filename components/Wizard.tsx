"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ScheduleData } from "@/lib/db";
import { suggestEmail } from "@/lib/emailTypo";
import {
  ADMISSION_YEARS,
  altProgramFor,
  ALT_PROGRAM_COMMON,
  CRITERIA_SOURCE,
  buildExams,
  EXAM_GROUPS,
  GRAD_TERMS,
  PROCESSING_DAYS,
  SCORE_RULES,
  type ExamGroupId,
  type ExamId,
} from "@/lib/data";
import {
  canShareImage,
  downloadImage,
  isInAppBrowser,
  isMobileDevice,
  makeScheduleImage,
  shareImage,
  type MadeImage,
} from "@/lib/exportImage";
import type { Choices } from "@/lib/progress";
import {
  applyChoice,
  criterionFor,
  examAllowed,
  dday,
  deadlines,
  departmentsOf,
  diffDays,
  formatDate,
  formatDateLong,
  judgeCriteria,
  planBadge,
  planExam,
  planNote,
  timelineItems,
  type ExamPlan,
} from "@/lib/plan";

type Step = "start" | "input" | "criteria" | "exams" | "plan" | "notify";
type OpenGroup = ExamGroupId | "alt" | null;
type NotifyState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "error"; message: string }
  | { status: "done"; link: string | null };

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

export default function Wizard() {
  const [step, setStep] = useState<Step>("start");
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [termId, setTermId] = useState<string>(GRAD_TERMS[0].id);
  const [selected, setSelected] = useState<ExamId[]>([]);
  const [openGroup, setOpenGroup] = useState<OpenGroup>(null);
  // 오늘 날짜는 버튼을 누르는 순간에 정한다 (렌더 중에 시계를 읽지 않는다).
  const [today, setToday] = useState<string | null>(null);

  const term = GRAD_TERMS.find((t) => t.id === termId) ?? GRAD_TERMS[0];
  const { certifyBy, applyBy } = deadlines(termId);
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
    if (!today) return [];
    return buildExams(schedule, "global")
      .filter((e) => examAllowed(row, e))
      .map((e) => planExam(e, termId, today));
  }, [today, termId, schedule, row]);
  // 시험 id → 학생이 직접 고른 회차. 고르지 않은 시험은 가장 빠른 회차로 안내한다.
  const [choices, setChoices] = useState<Choices>({});
  const chosenPlans = plans
    .filter((p) => selected.includes(p.exam.id) && p.recommended)
    .map((p) => applyChoice(p, choices[p.exam.id]));

  const canSubmitInput = year !== null && (dept !== null || !hasTable);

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
    setTermId(GRAD_TERMS[0].id);
    setSelected([]);
    setChoices({});
    setOpenGroup(null);
    setEmail("");
    setNotify({ status: "idle" });
    setStep("start");
    window.scrollTo(0, 0);
  }
  const altProgram = today ? altProgramFor(schedule, termId, today) : undefined;

  const [email, setEmail] = useState("");
  const [notify, setNotify] = useState<NotifyState>({ status: "idle" });
  // 휴대폰에서는 파일 내려받기가 막히는 브라우저가 많아, 만든 이미지를 화면에 띄워 저장하게 한다.
  const [imageView, setImageView] = useState<{ img: MadeImage; canShare: boolean; canDownload: boolean } | null>(null);
  const [imageError, setImageError] = useState(false);
  const emailFix = suggestEmail(email);

  async function subscribe() {
    if (year === null) return;
    setNotify({ status: "sending" });
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          year,
          dept,
          termId,
          exams: chosenPlans.map((p) => p.exam.id),
          choices,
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

  function toggleExam(id: ExamId) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function saveImage() {
    if (!today || year === null) return;
    setImageError(false);
    const img = await makeScheduleImage({
      subtitle: `${year}학번${dept ? ` · ${dept}` : ""} · ${term.label}`,
      sections: chosenPlans.map((p) => ({
        name: p.exam.name,
        note: planNote(p, hasDeadline),
        items: timelineItems(p, termId, row ? criterionFor(row, p.exam) : null).map((it) => ({
          label: it.label,
          dateText: showDate(today, it.date),
          dday: dday(today, it.date),
          hint: it.hint,
          accent: it.accent,
        })),
      })),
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
    if (isMobileDevice())
      setImageView({ img, canShare: canShareImage(img), canDownload: !isInAppBrowser() });
    else downloadImage(img);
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
                학번·학과·졸업 예정 학기만 넣으면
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
            <PrimaryButton onClick={() => setStep("input")}>내 기준 확인하기</PrimaryButton>
          </section>
        )}

        {step === "input" && (
          <section className="flex flex-col gap-9">
            <Title title="정보를 입력해 주세요" sub="가입 없이 바로 확인할 수 있습니다." />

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

            <Field label="졸업 예정 학기">
              <div className="flex flex-wrap gap-2">
                {GRAD_TERMS.map((t) => (
                  <Chip
                    key={t.id}
                    active={t.id === termId}
                    onClick={() => {
                      setTermId(t.id);
                      setSelected([]);
                    }}
                  >
                    {t.label}
                  </Chip>
                ))}
              </div>
            </Field>

            <PrimaryButton
              disabled={!canSubmitInput}
              onClick={() => {
                setToday(localToday());
                setStep("criteria");
              }}
            >
              내 기준 보기
            </PrimaryButton>
          </section>
        )}

        {step === "criteria" && year !== null && criteria && today && (
          <section className="flex flex-col gap-5">
            <Title
              title="내 졸업인증 기준"
              sub={`${year}학번${dept ? ` · ${dept}` : ""} · ${term.label}`}
            />

            {row ? (
              <div className="rounded-2xl border border-slate-200 p-5">
                <p className="text-sm text-slate-500">TOEIC 기준</p>
                <p className="mt-1 text-4xl font-bold text-slate-900">{row.toeic}점</p>
                <p className="mt-6 text-sm font-semibold text-slate-800">다른 시험으로 인증하면</p>
                <div className="mt-2 divide-y divide-slate-200 border-y border-slate-200 text-sm">
                  <Row label="TOEIC Speaking" value={row.toeicSpeaking} />
                  <Row label="OPIc" value={row.opic} />
                  <Row label="TOEFL iBT" value={row.toefl} />
                  <Row label="G-TELP" value={row.gtelp} />
                  <Row label="TEPS" value={row.teps} />
                  <Row label="IELTS" value={row.ielts} />
                  <Row label="HSK" value={row.hsk ? "3급" : "불인정"} />
                </div>
                <a
                  href={CRITERIA_SOURCE.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-4 block text-xs text-blue-700 underline underline-offset-2"
                >
                  근거: {CRITERIA_SOURCE.label} ({year}학번 표)
                </a>
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
                <p className="font-semibold text-amber-900">확인 필요</p>
                <p className="mt-1 text-sm leading-relaxed text-amber-900">
                  {criteria.status === "unknown" ? criteria.reason : ""} 추측한 값은 안내하지 않습니다.
                  학교 홈페이지의 학번별 기준표나 학과 사무실에서 본인 기준을 확인해 주세요.
                </p>
              </div>
            )}

            {hasDeadline ? (
              <div className="rounded-2xl border border-slate-200 p-5 text-sm">
                <Row
                  label="인증 신청 권장일"
                  value={`${formatDate(applyBy)} · ${dday(today, applyBy)}`}
                  strong
                />
                <Row label="인증 기한" value={formatDate(certifyBy)} />
                <p className="mt-3 text-xs leading-relaxed text-slate-500">
                  {term.label}은 {formatDate(certifyBy)}까지 인증이 끝나야 합니다. (학사안내 기준)
                  <br />
                  처리에 며칠이 걸려서 기한 {PROCESSING_DAYS}일 전 신청을 권장합니다.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-sm leading-relaxed text-blue-900">
                <p className="font-semibold">졸업까지 시간이 있습니다</p>
                <p className="mt-1">
                  미리 취득할 수 있지만 성적은 시험일로부터 2년간만 인정됩니다. 너무 일찍 응시하면 졸업
                  전에 만료될 수 있으니, 성적이 나오면 바로 인증 신청까지 해 두는 것이 안전합니다.
                </p>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 p-5">
              <p className="text-sm font-semibold text-slate-800">성적 인정 조건</p>
              <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-600">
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
              // 고를 수 있는 시험을 위에, 지금 못 고르는 시험은 아래에 작게 모은다.
              const pickable = groupPlans.filter((p) => !p.noSchedule && p.feasible.length > 0);
              const rest = groupPlans.filter((p) => p.noSchedule || p.feasible.length === 0);
              const sources = [
                ...new Set(pickable.map((p) => p.exam.scheduleSource).filter((x): x is string => !!x)),
              ];
              return (
                <div key={g.id} className="rounded-2xl border border-slate-200">
                  <GroupHeader
                    title={g.title}
                    summary={g.summary}
                    names={open ? "" : groupPlans.map((p) => p.exam.name).join(" · ")}
                    picked={picked}
                    open={open}
                    onClick={() => setOpenGroup(open ? null : g.id)}
                  />
                  {open && (
                    <div className="flex flex-col gap-2.5 border-t border-slate-200 p-3">
                      {pickable.map((p) => {
                        const on = selected.includes(p.exam.id);
                        return (
                          <button
                            key={p.exam.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggleExam(p.exam.id)}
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
                              <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                                {planBadge(p, hasDeadline)}
                              </span>
                            </div>
                            {p.recommended && (
                              <p className="mt-1 text-[13px] text-slate-600">
                                {p.rolling ? (
                                  p.last ? (
                                    <>늦어도 {formatDate(p.last.testDate)}까지 응시</>
                                  ) : (
                                    <>원하는 날짜를 골라 응시</>
                                  )
                                ) : (
                                  <>
                                    시험 {formatDate(p.recommended.testDate)} ·{" "}
                                    {g.id === "mock" ? "신청" : "접수"} 마감{" "}
                                    {formatDate(p.recommended.registrationDeadline)}
                                  </>
                                )}
                                {p.exam.fee ? ` · ${p.exam.fee}` : ""}
                              </p>
                            )}
                            {p.exam.id === "toefl" && (
                              <p className="mt-1 text-xs text-amber-800">
                                TOEFL은 2026년 1월부터 점수 체계가 바뀌었습니다. 새 점수로 인증받는 기준은
                                국제어학원에 확인하세요.
                              </p>
                            )}
                          </button>
                        );
                      })}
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
                                {p.noSchedule ? (
                                  <a
                                    href={p.exam.siteUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="shrink-0 text-xs text-blue-700 underline underline-offset-2"
                                  >
                                    일정 준비 중 · 사이트 확인
                                  </a>
                                ) : (
                                  <span className="shrink-0 text-xs text-slate-500">
                                    {planBadge(p, hasDeadline)}
                                  </span>
                                )}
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
                names={
                  altProgram
                    ? `접수 ${formatDate(altProgram.applyTo)}까지`
                    : hasDeadline
                      ? "이번 학기 일정은 아직 공지 전"
                      : ALT_PROGRAM_COMMON.frequency
                }
                picked={0}
                open={openGroup === "alt"}
                onClick={() => setOpenGroup(openGroup === "alt" ? null : "alt")}
              />
              {openGroup === "alt" && (
                <div className="border-t border-slate-200 p-4 text-sm">
                  <p className="leading-relaxed text-slate-600">
                    기준 점수를 넘기 어려울 때, 수업을 이수하면 졸업인증 자격을 주는 프로그램입니다.
                  </p>
                  {altProgram ? (
                    <div className="mt-3 rounded-xl bg-slate-50 p-4">
                      <p className="font-semibold text-slate-900">{altProgram.title}</p>
                      <Row
                        label="접수 기간"
                        value={`${formatDate(altProgram.applyFrom)} ~ ${formatDate(altProgram.applyTo)}`}
                        strong
                      />
                      <Row
                        label="수업 기간"
                        value={`${formatDate(altProgram.classFrom)} ~ ${formatDate(altProgram.classTo)}`}
                      />
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">{altProgram.note}</p>
                      <a
                        href={altProgram.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 block text-xs text-blue-700 underline underline-offset-2"
                      >
                        근거: {altProgram.sourceLabel}
                      </a>
                    </div>
                  ) : (
                    <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
                      {hasDeadline
                        ? `${term.label}에 맞는 일정은 아직 공지되지 않았습니다.`
                        : "졸업 전 학기에 맞는 일정이 공지되면 확인하세요."}{" "}
                      {ALT_PROGRAM_COMMON.frequency} 열립니다.
                    </p>
                  )}
                  <div className="mt-3">
                    <Row label="수강료" value={ALT_PROGRAM_COMMON.fee} />
                  </div>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600">
                    <li>대상: {ALT_PROGRAM_COMMON.target}</li>
                    <li>이수 조건: {ALT_PROGRAM_COMMON.pass}</li>
                    <li>신청: {ALT_PROGRAM_COMMON.howToApply}</li>
                  </ul>
                  <a
                    href={ALT_PROGRAM_COMMON.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 block text-xs text-blue-700 underline underline-offset-2"
                  >
                    국제어학원 대체프로그램 안내 페이지
                  </a>
                </div>
              )}
            </div>

            <NavButtons
              onBack={() => setStep("criteria")}
              onNext={() => setStep("plan")}
              nextLabel={selected.length > 0 ? `내 일정 만들기 (${selected.length}개)` : "시험을 선택해 주세요"}
              nextDisabled={selected.length === 0}
            />
          </section>
        )}

        {step === "plan" && today && (
          <section className="flex flex-col gap-5">
            <Title
              title="내 졸업인증 일정"
              sub={
                hasDeadline
                  ? `${term.label} 인증 기한에서 거꾸로 계산했습니다.`
                  : "지금 볼 수 있는 가장 가까운 시험입니다."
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
            <button
              type="button"
              onClick={saveImage}
              className="w-full rounded-xl border-2 border-blue-700 px-4 py-3.5 text-base font-bold text-blue-800"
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
            />
          </section>
        )}

        {step === "notify" && (
          <section className="flex flex-col gap-5">
            <Title
              title="마감 전에 알려드립니다"
              sub="접수 마감과 인증 신청 권장일의 14일 전, 3일 전, 당일에 메일을 보냅니다."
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
                  <li>알림 받을 시험: {chosenPlans.map((p) => p.exam.name).join(", ")}</li>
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
              이미지를 길게 눌러 저장해 주세요.
              {imageView.canShare && (
                <span className="block font-normal text-slate-600">
                  아래 버튼으로 사진첩에 저장하거나 공유할 수도 있습니다.
                </span>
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
                imageView.canShare || imageView.canDownload ? "" : "flex-1"
              }`}
            >
              닫기
            </button>
            {imageView.canShare ? (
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

function GroupHeader({
  title,
  summary,
  names,
  picked,
  open,
  onClick,
}: {
  title: string;
  summary: string;
  names: string;
  picked: number;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className="flex w-full items-start gap-3 p-4 text-left"
    >
      <span className="mt-0.5 text-slate-400">{open ? "▾" : "▸"}</span>
      <span className="flex-1">
        <span className="flex items-center gap-2">
          <span className="text-lg font-bold text-slate-900">{title}</span>
          {picked > 0 && (
            <span className="rounded-full bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white">
              {picked}개 선택
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-sm text-slate-600">{summary}</span>
        {names && <span className="mt-0.5 block text-xs text-slate-400">{names}</span>}
      </span>
    </button>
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
  items: { label: string; date: string; hint: string; accent?: boolean }[];
  /** 주면 "회차 바꾸기"가 나온다. 고른 회차 이름을 받는다. */
  onPick?: (round: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const mock = plan.exam.group === "mock";
  const canPick = onPick !== undefined && !plan.rolling && plan.feasible.length > 1;
  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-bold text-slate-900">
          {plan.exam.name}
        </h3>
        <a
          href={plan.exam.siteUrl}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 text-sm font-semibold text-blue-700 underline underline-offset-2"
        >
          {plan.exam.group === "mock" ? "신청 사이트" : "접수 사이트"}
        </a>
      </div>
      <p className="mt-1 text-sm text-slate-600">{note}</p>
      {canPick && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700"
          >
            {open ? "회차 목록 닫기" : `회차 바꾸기 · 가능한 회차 ${plan.feasible.length}개`}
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
                        {s.round} · {mock ? "신청" : "접수"} 마감 {formatDate(s.registrationDeadline)} · 성적{" "}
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
      <ol className="mt-5 flex flex-col">
        {items.map((it, i) => (
          <li key={it.label} className="flex gap-4">
            <div className="flex flex-col items-center">
              <span
                className={`mt-1 h-3.5 w-3.5 rounded-full border-2 ${
                  it.accent ? "border-blue-600 bg-blue-600" : "border-blue-600 bg-white"
                }`}
              />
              {i < items.length - 1 && <span className="w-0.5 flex-1 bg-slate-200" />}
            </div>
            <div className="flex-1 pb-5">
              <div className="flex items-baseline justify-between gap-2">
                <span className={`font-semibold ${it.accent ? "text-blue-800" : "text-slate-900"}`}>
                  {it.label}
                </span>
                <span className="shrink-0 text-sm tabular-nums text-slate-700">
                  {showDate(today, it.date)}
                  <span className="ml-2 font-semibold text-blue-700">{dday(today, it.date)}</span>
                </span>
              </div>
              <p className="text-xs text-slate-500">{it.hint}</p>
            </div>
          </li>
        ))}
      </ol>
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

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <span className="text-slate-500">{label}</span>
      <span className={strong ? "font-bold text-blue-800" : "font-semibold text-slate-900"}>
        {value}
      </span>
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
