"use client";

import { useState } from "react";
import type { CheckedExtraction, CheckedItem } from "@/lib/ai/checks";
import type { Extraction } from "@/lib/ai/extract";

type SourceRow = {
  id: string;
  url: string;
  auto_check: boolean;
  last_checked_at: string | null;
  last_changed_at: string | null;
  last_error: string | null;
};

type PendingRow = {
  id: string;
  source_url: string | null;
  all_ok: boolean;
  created_at: string;
  result: { summary: string; sessions: unknown[]; programs: unknown[]; rolling_rules: unknown[] };
};

type ApiResult = {
  id: string | null;
  source: { url: string | null; chars: number; hash: string; pasted: boolean };
  result: Extraction;
  checked: CheckedExtraction;
};

const EXAM_NAME: Record<string, string> = {
  toeic: "TOEIC",
  "toeic-speaking": "TOEIC Speaking",
  opic: "OPIc",
  toefl: "TOEFL iBT",
  gtelp: "G-TELP",
  teps: "TEPS",
  ielts: "IELTS",
  hsk: "HSK",
  "mock-toeic": "모의토익",
  "mock-speaking": "모의토익스피킹",
  "mock-opic": "모의오픽",
};

export default function AdminConsole() {
  const [secret, setSecret] = useState("");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ApiResult | null>(null);
  const [decision, setDecision] = useState<string | null>(null);
  const [sources, setSources] = useState<SourceRow[] | null>(null);
  const [pending, setPending] = useState<PendingRow[]>([]);

  async function decidePending(id: string, action: "approve" | "reject") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-secret": secret },
        body: JSON.stringify({ id, action }),
      });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "처리하지 못했어요.");
      else setPending((prev) => prev.filter((p) => p.id !== id));
    } catch {
      setError("서버에 연결하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  async function decide(action: "approve" | "reject") {
    if (!data?.id) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-secret": secret },
        body: JSON.stringify({ id: data.id, action }),
      });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "처리하지 못했어요.");
      else if (action === "reject") setDecision("반려했어요. 서비스에는 반영되지 않았어요.");
      else {
        const m = json.summary as { sessions: number; rules: number; programs: number; skipped: number };
        setDecision(
          `반영했어요: 시험 회차 ${m.sessions}개, 수시 규칙 ${m.rules}개, 프로그램 ${m.programs}개` +
            (m.skipped > 0 ? ` · 검사를 통과하지 못한 ${m.skipped}개는 건너뛰었어요` : ""),
        );
      }
    } catch {
      setError("서버에 연결하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  async function loadSources() {
    setError(null);
    try {
      const res = await fetch("/api/admin/pending", { headers: { "x-admin-secret": secret } });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "목록을 가져오지 못했어요.");
      else {
        setSources(json.sources as SourceRow[]);
        setPending(json.pending as PendingRow[]);
      }
    } catch {
      setError("서버에 연결하지 못했어요.");
    }
  }

  async function run() {
    setBusy(true);
    setError(null);
    setData(null);
    setDecision(null);
    try {
      const res = await fetch("/api/admin/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-secret": secret },
        body: JSON.stringify({ url, text }),
      });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "요청이 실패했어요.");
      else setData(json as ApiResult);
    } catch {
      setError("서버에 연결하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  const total = data
    ? data.checked.sessions.length + data.checked.programs.length + data.checked.rolling_rules.length
    : 0;

  return (
    <div className="mx-auto w-full max-w-4xl px-5 py-8">
      <h1 className="text-2xl font-bold text-slate-900">운영자 · AI 일정 추출</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
        시험 공식 홈페이지나 국제어학원 공지의 주소를 넣으면 AI가 일정을 뽑아요. 뽑은 결과는 자동
        검사를 거치고, 승인해야 서비스에 반영돼요.
      </p>

      <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <label className="text-sm font-semibold text-slate-800">
          운영자 비밀 문자열
          <input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            autoComplete="off"
            className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-base font-normal outline-none focus:border-blue-600"
          />
        </label>
        <label className="text-sm font-semibold text-slate-800">
          공지 주소
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-base font-normal outline-none focus:border-blue-600"
          />
        </label>
        <label className="text-sm font-semibold text-slate-800">
          또는 본문 붙여넣기 (주소로 안 가져와질 때)
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-normal outline-none focus:border-blue-600"
          />
        </label>
        <button
          type="button"
          onClick={run}
          disabled={busy || !secret || (!url.trim() && !text.trim())}
          className="rounded-xl bg-blue-700 px-4 py-3 text-base font-bold text-white disabled:bg-slate-300"
        >
          {busy ? "AI가 읽는 중… (최대 1~2분)" : "AI로 일정 추출"}
        </button>
        {error && (
          <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
            {error}
          </p>
        )}
      </div>

      {data && (
        <div className="mt-6 flex flex-col gap-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                  data.checked.allOk && total > 0
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {total === 0
                  ? "일정 없음"
                  : data.checked.allOk
                    ? `${total}개 항목 모두 자동 검사 통과`
                    : "확인이 필요한 항목이 있어요"}
              </span>
              <span className="text-xs text-slate-500">
                {data.source.pasted ? "붙여넣은 본문" : "주소에서 가져옴"} ·{" "}
                {data.source.chars.toLocaleString()}자
              </span>
            </div>
            <p className="mt-3 text-sm text-slate-800">{data.result.summary}</p>
            {data.result.uncertain.length > 0 && (
              <div className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p className="font-semibold">AI가 확정하지 못한 점</p>
                <ul className="mt-1 list-disc pl-5">
                  {data.result.uncertain.map((u) => (
                    <li key={u}>{u}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {data.checked.sessions.length > 0 && (
            <Section title={`시험 회차 ${data.checked.sessions.length}개`}>
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">시험</th>
                    <th className="py-2 pr-3 font-semibold">회차</th>
                    <th className="py-2 pr-3 font-semibold">접수 마감</th>
                    <th className="py-2 pr-3 font-semibold">시험일</th>
                    <th className="py-2 pr-3 font-semibold">성적 발표</th>
                    <th className="py-2 font-semibold">검사</th>
                  </tr>
                </thead>
                <tbody>
                  {data.checked.sessions.map((s, i) => (
                    <tr key={i} className="border-t border-slate-100 align-top">
                      <td className="py-2 pr-3 font-semibold text-slate-900">
                        {EXAM_NAME[s.item.exam] ?? s.item.exam}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{s.item.round}</td>
                      <td className="py-2 pr-3 tabular-nums">{s.item.registration_deadline}</td>
                      <td className="py-2 pr-3 tabular-nums">{s.item.test_dates.join(", ")}</td>
                      <td className="py-2 pr-3 tabular-nums">{s.item.score_release_date}</td>
                      <td className="py-2">
                        <Checks item={s} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          {data.checked.programs.length > 0 && (
            <Section title={`프로그램 ${data.checked.programs.length}개`}>
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">이름</th>
                    <th className="py-2 pr-3 font-semibold">접수 기간</th>
                    <th className="py-2 pr-3 font-semibold">수업 기간</th>
                    <th className="py-2 font-semibold">검사</th>
                  </tr>
                </thead>
                <tbody>
                  {data.checked.programs.map((p, i) => (
                    <tr key={i} className="border-t border-slate-100 align-top">
                      <td className="py-2 pr-3 font-semibold text-slate-900">{p.item.title}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {p.item.apply_from} ~ {p.item.apply_to}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {p.item.class_from} ~ {p.item.class_to}
                      </td>
                      <td className="py-2">
                        <Checks item={p} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          {data.checked.rolling_rules.length > 0 && (
            <Section title={`수시 응시 규칙 ${data.checked.rolling_rules.length}개`}>
              <ul className="flex flex-col gap-2 text-sm">
                {data.checked.rolling_rules.map((r, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{EXAM_NAME[r.item.exam] ?? r.item.exam}</strong> · 시험{" "}
                      {r.item.result_days}일 뒤 성적 발표
                      {r.item.register_lead_days !== null &&
                        ` · 시험 ${r.item.register_lead_days}일 전까지 접수`}
                    </span>
                    <Checks item={r} />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
            {decision ? (
              <p className="font-semibold text-emerald-800">{decision}</p>
            ) : data.id ? (
              <>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => decide("approve")}
                    disabled={busy || total === 0}
                    className="rounded-xl bg-emerald-700 px-4 py-2.5 font-bold text-white disabled:bg-slate-300"
                  >
                    승인하고 서비스에 반영
                  </button>
                  <button
                    type="button"
                    onClick={() => decide("reject")}
                    disabled={busy}
                    className="rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700"
                  >
                    반려
                  </button>
                </div>
                <p className="mt-2">
                  승인하면 자동 검사를 통과한 항목만 학생 화면의 일정에 반영돼요.
                  {!data.source.pasted && " 이 주소는 매일 한 번 다시 확인해요."}
                </p>
              </>
            ) : (
              <p>DB가 연결되지 않아 저장하지 못했어요. 결과만 확인할 수 있어요.</p>
            )}
          </div>
        </div>
      )}

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">승인 대기와 매일 확인하는 주소</h2>
          <button
            type="button"
            onClick={loadSources}
            disabled={!secret}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            목록 불러오기
          </button>
        </div>
        {sources && (
          <div className="mt-4">
            <h3 className="font-bold text-slate-900">승인 대기 {pending.length}건</h3>
            {pending.length === 0 && (
              <p className="mt-1 text-sm text-slate-500">승인을 기다리는 추출 결과가 없어요.</p>
            )}
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {pending.map((p) => (
                <li key={p.id} className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <p className="break-all font-semibold text-slate-900">
                    {p.source_url ?? "붙여넣은 본문"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {p.created_at.slice(0, 16).replace("T", " ")} · 회차 {p.result.sessions.length}개 ·
                    프로그램 {p.result.programs.length}개 · 수시 규칙 {p.result.rolling_rules.length}개 ·{" "}
                    {p.all_ok ? "자동 검사 모두 통과" : "검사를 통과하지 못한 항목 있음"}
                  </p>
                  <p className="mt-1 text-slate-700">{p.result.summary}</p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => decidePending(p.id, "approve")}
                      disabled={busy}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white disabled:bg-slate-300"
                    >
                      승인
                    </button>
                    <button
                      type="button"
                      onClick={() => decidePending(p.id, "reject")}
                      disabled={busy}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700"
                    >
                      반려
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <h3 className="mt-5 font-bold text-slate-900">등록된 주소</h3>
          </div>
        )}
        {sources && sources.length === 0 && (
          <p className="mt-3 text-sm text-slate-500">아직 등록된 주소가 없어요.</p>
        )}
        {sources && sources.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {sources.map((s) => (
              <li key={s.id} className="rounded-xl bg-slate-50 px-4 py-3">
                <p className="break-all font-semibold text-slate-900">{s.url}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  마지막 확인 {s.last_checked_at ? s.last_checked_at.slice(0, 16).replace("T", " ") : "없음"}
                  {s.last_changed_at && ` · 마지막 변경 ${s.last_changed_at.slice(0, 10)}`}
                  {s.last_error && ` · 오류: ${s.last_error}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold text-slate-900">{title}</h2>
      <div className="mt-3 overflow-x-auto">{children}</div>
    </div>
  );
}

function Checks<T>({ item }: { item: CheckedItem<T> }) {
  if (item.ok) {
    return <span className="font-semibold text-emerald-700">통과</span>;
  }
  return (
    <ul className="text-xs text-rose-700">
      {item.checks
        .filter((c) => !c.ok)
        .map((c) => (
          <li key={c.label}>✗ {c.detail ?? c.label}</li>
        ))}
    </ul>
  );
}
