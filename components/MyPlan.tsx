"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Notice, Timeline } from "@/components/Wizard";
import { GRAD_TERMS, buildExams } from "@/lib/data";
import type { ScheduleData } from "@/lib/db";
import {
  applyChoice,
  criterionFor,
  dday,
  deadlines,
  formatDate,
  judgeCriteria,
  planBadge,
  planExam,
  planNote,
  timelineItems,
} from "@/lib/plan";
import { PROGRESS_STEPS, stepLabel, type MyInfo, type ProgressStep } from "@/lib/progress";

type Loaded = { me: MyInfo; schedule: ScheduleData | null; today: string };

function localToday(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export default function MyPlan() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [meRes, scheduleRes] = await Promise.all([
          fetch(`/api/me?token=${encodeURIComponent(token)}`),
          fetch("/api/schedule"),
        ]);
        const meJson = (await meRes.json()) as MyInfo & { error?: string };
        if (!alive) return;
        if (!meRes.ok) {
          setError(meJson.error ?? "내 일정을 열지 못했습니다.");
          return;
        }
        const schedule = scheduleRes.ok ? ((await scheduleRes.json()) as ScheduleData) : null;
        if (alive) setData({ me: meJson, schedule, today: localToday() });
      } catch {
        if (alive) setError("서버에 연결하지 못했습니다. 잠시 뒤에 다시 열어 주세요.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  const plans = useMemo(() => {
    if (!data) return [];
    return buildExams(data.schedule, "global")
      .filter((e) => data.me.exams.includes(e.id))
      .map((e) => applyChoice(planExam(e, data.me.termId, data.today), data.me.progress[e.id]?.round));
  }, [data]);

  async function save(body: { progress?: MyInfo["progress"]; unsubscribe?: boolean }) {
    if (!data) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...body }),
      });
      const json = (await res.json()) as MyInfo & { error?: string };
      if (!res.ok) setError(json.error ?? "저장하지 못했습니다.");
      else setData({ ...data, me: json });
    } catch {
      setError("서버에 연결하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  function toggle(examId: string, step: ProgressStep) {
    if (!data) return;
    const current = data.me.progress[examId] ?? {};
    const progress = { ...data.me.progress, [examId]: { ...current, [step]: !current[step] } };
    // 누른 즉시 화면에 반영하고, 저장은 뒤에서 한다.
    setData({ ...data, me: { ...data.me, progress } });
    void save({ progress });
  }

  function pick(examId: string, round: string) {
    if (!data || data.me.progress[examId]?.round === round) return;
    // 다른 회차로 바꾸면 예전 회차의 체크는 지운다.
    const progress = { ...data.me.progress, [examId]: { round } };
    setData({ ...data, me: { ...data.me, progress } });
    void save({ progress });
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-white shadow-sm">
      <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <Link href="/" className="text-lg font-bold tracking-tight text-blue-800">
          졸업영어 내비
        </Link>
        <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-800">
          내 일정
        </span>
      </header>

      <main className="flex flex-1 flex-col gap-5 px-5 py-6">
        {error && (
          <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>
        )}
        {!data && !error && <p className="text-sm text-slate-500">내 일정을 불러오는 중입니다…</p>}
        {data && (
          <Body data={data} plans={plans} saving={saving} onToggle={toggle} onPick={pick} onSave={save} />
        )}
      </main>
    </div>
  );
}

function Body({
  data,
  plans,
  saving,
  onToggle,
  onPick,
  onSave,
}: {
  data: Loaded;
  plans: ReturnType<typeof planExam>[];
  saving: boolean;
  onToggle: (examId: string, step: ProgressStep) => void;
  onPick: (examId: string, round: string) => void;
  onSave: (body: { unsubscribe: boolean }) => void;
}) {
  const { me, today } = data;
  const term = GRAD_TERMS.find((t) => t.id === me.termId) ?? GRAD_TERMS[0];
  const { certifyBy, applyBy } = deadlines(me.termId);
  const hasDeadline = certifyBy !== null && applyBy !== null;
  const criteria = judgeCriteria(me.admissionYear, me.dept);
  const row = criteria.status === "ok" ? criteria.row : null;

  return (
    <>
      <div className="rounded-2xl bg-blue-700 p-5 text-white">
        <p className="text-sm text-blue-100">
          {me.admissionYear}학번{me.dept ? ` · ${me.dept}` : ""} · {term.label}
        </p>
        {certifyBy && applyBy ? (
          <>
            <p className="mt-2 text-3xl font-bold">인증 기한 {dday(today, certifyBy)}</p>
            <p className="mt-1 text-sm text-blue-100">
              인증 기한 {formatDate(certifyBy)} · 인증 신청 권장일 {formatDate(applyBy)} (
              {dday(today, applyBy)})
            </p>
          </>
        ) : (
          <p className="mt-2 text-xl font-bold">졸업 학기가 정해지면 기한을 계산해 드립니다</p>
        )}
      </div>

      {plans.map((p) => {
        const mock = p.exam.group === "mock";
        const done = me.progress[p.exam.id] ?? {};
        return (
          <section key={p.exam.id} className="flex flex-col gap-3">
            {p.recommended ? (
              <Timeline
                plan={p}
                today={today}
                note={planNote(p, hasDeadline)}
                items={timelineItems(p, me.termId, row ? criterionFor(row, p.exam) : null)}
                onPick={(round) => onPick(p.exam.id, round)}
              />
            ) : (
              <div className="rounded-2xl border border-slate-200 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-lg font-bold text-slate-900">{p.exam.name}</h3>
                  <span className="rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600">
                    {planBadge(p, hasDeadline)}
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-600">
                  지금 안내할 수 있는 회차가 없습니다. 새 일정이 올라오면 이 화면에 나타납니다.
                </p>
                <a
                  href={p.exam.siteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 block text-sm font-semibold text-blue-700 underline underline-offset-2"
                >
                  {p.exam.siteName}
                </a>
              </div>
            )}
            <div className="grid grid-cols-4 gap-2" role="group" aria-label={`${p.exam.name} 진행 체크`}>
              {PROGRESS_STEPS.map((step) => {
                const on = done[step] === true;
                return (
                  <button
                    key={step}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onToggle(p.exam.id, step)}
                    className={`rounded-xl border px-1 py-2.5 text-sm font-semibold transition ${
                      on
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    {on ? "✓ " : ""}
                    {stepLabel(step, mock)}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      <p className="text-xs leading-relaxed text-slate-500">
        끝낸 단계를 누르면 저장됩니다. 체크한 단계는 더 이상 알리지 않습니다.
        {saving ? " 저장하는 중…" : ""}
      </p>

      <Notice />

      <div className="rounded-2xl border border-slate-200 p-4 text-sm text-slate-600">
        <p>
          알림 받는 주소: <span className="font-semibold text-slate-900">{me.email}</span>
        </p>
        <p className="mt-1">
          {me.unsubscribed
            ? "지금은 알림이 꺼져 있습니다."
            : "접수 마감과 인증 신청 권장일의 14일 전, 3일 전, 당일에 메일을 보냅니다."}
        </p>
        <button
          type="button"
          disabled={saving}
          onClick={() => onSave({ unsubscribe: !me.unsubscribed })}
          className="mt-3 rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 disabled:opacity-50"
        >
          {me.unsubscribed ? "알림 다시 받기" : "알림 끄기"}
        </button>
      </div>
    </>
  );
}
