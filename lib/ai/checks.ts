// AI가 뽑은 결과를 규칙으로 다시 검사한다. AI를 쓰지 않는다.
import type { Extraction } from "./extract";

export type Check = { ok: boolean; label: string; detail?: string };

export type CheckedItem<T> = { item: T; checks: Check[]; ok: boolean };

export type CheckedExtraction = {
  sessions: CheckedItem<Extraction["sessions"][number]>[];
  programs: CheckedItem<Extraction["programs"][number]>[];
  rolling_rules: CheckedItem<Extraction["rolling_rules"][number]>[];
  /** 모든 항목이 검사를 통과했는지 */
  allOk: boolean;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function validDate(iso: string): boolean {
  if (!ISO.test(iso)) return false;
  const d = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

/** 공백과 기호 차이를 무시하고 비교하기 위한 정규화 */
function squash(s: string): string {
  return s.replace(/[\s|·ㆍ]+/g, "");
}

/** 원문에 그 월·일이 적혀 있는지. "12.07", "12/7", "12월 7일" 같은 표기를 모두 본다. */
function dateInSource(iso: string, source: string): boolean {
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const mm = `0?${m}`;
  const dd = `0?${d}`;
  const re = new RegExp(`(^|[^0-9])${mm}\\s*(\\.|/|-|월)\\s*${dd}([^0-9]|$)`);
  return re.test(source);
}

function evidenceCheck(evidence: string, sourceSquashed: string): Check {
  const e = squash(evidence);
  const ok = e.length >= 6 && sourceSquashed.includes(e);
  return {
    ok,
    label: "근거 문장이 원문에 있음",
    detail: ok ? undefined : "AI가 근거로 든 문장을 원문에서 찾지 못했어요.",
  };
}

function datesCheck(dates: string[], source: string): Check {
  const bad = dates.filter((d) => !validDate(d));
  if (bad.length > 0) {
    return { ok: false, label: "날짜 형식", detail: `올바르지 않은 날짜: ${bad.join(", ")}` };
  }
  const missing = dates.filter((d) => !dateInSource(d, source));
  return {
    ok: missing.length === 0,
    label: "날짜가 원문에 적혀 있음",
    detail: missing.length === 0 ? undefined : `원문에서 못 찾은 날짜: ${missing.join(", ")}`,
  };
}

function wrap<T>(item: T, checks: Check[]): CheckedItem<T> {
  return { item, checks, ok: checks.every((c) => c.ok) };
}

export function checkExtraction(result: Extraction, source: string): CheckedExtraction {
  const sq = squash(source);

  const sessions = result.sessions.map((s) => {
    const all = [
      ...(s.registration_start ? [s.registration_start] : []),
      s.registration_deadline,
      ...s.test_dates,
      s.score_release_date,
    ];
    const firstTest = [...s.test_dates].sort()[0];
    const lastTest = [...s.test_dates].sort().at(-1);
    const orderOk =
      s.test_dates.length > 0 &&
      firstTest !== undefined &&
      lastTest !== undefined &&
      (!s.registration_start || s.registration_start <= s.registration_deadline) &&
      s.registration_deadline <= firstTest &&
      lastTest <= s.score_release_date;
    return wrap(s, [
      datesCheck(all, source),
      {
        ok: orderOk,
        label: "날짜 순서 (접수 마감 ≤ 시험일 ≤ 성적 발표)",
        detail: orderOk ? undefined : "날짜 순서가 맞지 않아요.",
      },
      evidenceCheck(s.evidence, sq),
    ]);
  });

  const programs = result.programs.map((p) => {
    const orderOk = p.apply_from <= p.apply_to && p.class_from <= p.class_to && p.apply_from <= p.class_from;
    return wrap(p, [
      datesCheck([p.apply_from, p.apply_to, p.class_from, p.class_to], source),
      {
        ok: orderOk,
        label: "기간 순서 (접수 시작 ≤ 접수 마감, 수업 시작 ≤ 수업 끝)",
        detail: orderOk ? undefined : "기간 순서가 맞지 않아요.",
      },
      evidenceCheck(p.evidence, sq),
    ]);
  });

  const rolling_rules = result.rolling_rules.map((r) => {
    const rangeOk =
      r.result_days >= 0 && r.result_days <= 60 && (r.register_lead_days === null || r.register_lead_days >= 0);
    return wrap(r, [
      { ok: rangeOk, label: "일수 범위", detail: rangeOk ? undefined : "일수가 비정상적이에요." },
      evidenceCheck(r.evidence, sq),
    ]);
  });

  const allOk = [...sessions, ...programs, ...rolling_rules].every((x) => x.ok);
  return { sessions, programs, rolling_rules, allOk };
}
