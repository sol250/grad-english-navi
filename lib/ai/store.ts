// AI 추출 결과를 저장하고, 승인되면 서비스 일정에 반영한다.
import { db } from "@/lib/db";
import type { CheckedExtraction } from "./checks";
import type { Extraction } from "./extract";
import type { ScheduleChange } from "@/lib/reminders";

/** 공지 주소를 등록(이미 있으면 갱신)하고 id 를 돌려준다. */
export async function upsertSource(url: string, hash: string, changed: boolean): Promise<string> {
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("sources")
    .upsert(
      {
        url,
        last_hash: hash,
        last_checked_at: now,
        last_error: null,
        ...(changed ? { last_changed_at: now } : {}),
      },
      { onConflict: "url" },
    )
    .select("id")
    .single();
  if (error) throw new Error(`공지 주소를 저장하지 못했어요: ${error.message}`);
  return data.id as string;
}

export async function saveExtraction(input: {
  sourceId: string | null;
  sourceUrl: string | null;
  sourceHash: string;
  result: Extraction;
  checked: CheckedExtraction;
}): Promise<string> {
  const { data, error } = await db()
    .from("extractions")
    .insert({
      source_id: input.sourceId,
      source_url: input.sourceUrl,
      source_hash: input.sourceHash,
      result: input.result,
      checked: input.checked,
      all_ok: input.checked.allOk,
    })
    .select("id")
    .single();
  if (error) throw new Error(`추출 결과를 저장하지 못했어요: ${error.message}`);
  return data.id as string;
}

export type ApproveSummary = {
  sessions: number;
  rules: number;
  programs: number;
  skipped: number;
  /** 이미 안내하던 회차 가운데 날짜가 바뀐 것 */
  changes: ScheduleChange[];
};

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** 자동 검사를 통과한 항목만 서비스 일정에 반영한다. 통과하지 못한 항목은 건너뛴다. */
export async function approveExtraction(id: string): Promise<ApproveSummary> {
  const client = db();
  const { data: row, error } = await client
    .from("extractions")
    .select("id, status, checked")
    .eq("id", id)
    .single();
  if (error || !row) throw new Error("추출 결과를 찾지 못했어요.");
  if (row.status !== "pending") throw new Error("이미 처리된 결과예요.");

  const checked = row.checked as CheckedExtraction;
  const now = new Date().toISOString();
  const okSessions = checked.sessions.filter((s) => s.ok).map((s) => s.item);
  const okRules = checked.rolling_rules.filter((r) => r.ok).map((r) => r.item);
  const okPrograms = checked.programs.filter((p) => p.ok).map((p) => p.item);
  const skipped =
    checked.sessions.length + checked.rolling_rules.length + checked.programs.length -
    (okSessions.length + okRules.length + okPrograms.length);

  const changes: ScheduleChange[] = [];
  if (okSessions.length > 0) {
    // 반영하기 전에, 이미 있던 회차와 날짜가 달라지는 것을 찾아 둔다.
    const { data: before, error: eb } = await client
      .from("exam_sessions")
      .select("exam, round, campus, registration_deadline, test_dates, score_release_date")
      .in("exam", [...new Set(okSessions.map((s) => s.exam))]);
    if (eb) throw new Error(`기존 일정을 확인하지 못했어요: ${eb.message}`);
    const old = new Map((before ?? []).map((r) => [`${r.exam}|${r.round}`, r]));
    // 회차 번호가 없는 시험은 AI가 회차 이름을 읽을 때마다 조금씩 다르게 붙일 수 있다
    // (예: "2026.12.06 회차" 와 "2026.12.06 (일)"). 이름이 달라도 시험·캠퍼스·시험일이 같으면
    // 같은 회차로 보고 기존 이름을 그대로 쓴다. 그러지 않으면 같은 회차가 두 번 들어간다.
    const dateKey = (exam: string, campus: string | null, dates: string[]) =>
      `${exam}|${campus ?? ""}|${[...dates].sort().join()}`;
    const sameDates = new Map(
      (before ?? []).map((r) => [dateKey(r.exam, r.campus, r.test_dates as string[]), r.round as string]),
    );
    for (const s of okSessions) {
      if (old.has(`${s.exam}|${s.round}`)) continue;
      const known = sameDates.get(dateKey(s.exam, s.campus, s.test_dates));
      if (known) s.round = known;
    }
    for (const s of okSessions) {
      const prev = old.get(`${s.exam}|${s.round}`);
      if (!prev) continue;
      const tests = [...s.test_dates].sort();
      const parts: string[] = [];
      if (prev.registration_deadline !== s.registration_deadline) {
        parts.push(`접수 마감 ${md(prev.registration_deadline)} → ${md(s.registration_deadline)}`);
      }
      if ((prev.test_dates as string[]).join() !== tests.join()) {
        parts.push(`시험일 ${(prev.test_dates as string[]).map(md).join("·")} → ${tests.map(md).join("·")}`);
      }
      if (prev.score_release_date !== s.score_release_date) {
        parts.push(`성적 발표 ${md(prev.score_release_date)} → ${md(s.score_release_date)}`);
      }
      if (parts.length > 0) {
        changes.push({
          exam: s.exam,
          round: s.round,
          line: parts.join(", "),
          key: `${s.exam}:${s.round}:${s.registration_deadline}:${tests.join()}:${s.score_release_date}`,
        });
      }
    }
    const { error: e } = await client.from("exam_sessions").upsert(
      okSessions.map((s) => ({
        exam: s.exam,
        round: s.round,
        campus: s.campus,
        registration_start: s.registration_start,
        registration_deadline: s.registration_deadline,
        test_dates: [...s.test_dates].sort(),
        score_release_date: s.score_release_date,
        evidence: s.evidence,
        extraction_id: id,
        updated_at: now,
      })),
      { onConflict: "exam,round" },
    );
    if (e) throw new Error(`시험 회차를 반영하지 못했어요: ${e.message}`);
  }
  if (okRules.length > 0) {
    const { error: e } = await client.from("rolling_rules").upsert(
      okRules.map((r) => ({
        exam: r.exam,
        register_lead_days: r.register_lead_days,
        result_days: r.result_days,
        evidence: r.evidence,
        extraction_id: id,
        updated_at: now,
      })),
      { onConflict: "exam" },
    );
    if (e) throw new Error(`수시 응시 규칙을 반영하지 못했어요: ${e.message}`);
  }
  if (okPrograms.length > 0) {
    const { error: e } = await client.from("programs").upsert(
      okPrograms.map((p) => ({
        title: p.title,
        apply_from: p.apply_from,
        apply_to: p.apply_to,
        class_from: p.class_from,
        class_to: p.class_to,
        evidence: p.evidence,
        extraction_id: id,
        updated_at: now,
      })),
      { onConflict: "title" },
    );
    if (e) throw new Error(`프로그램 일정을 반영하지 못했어요: ${e.message}`);
  }

  const { error: e2 } = await client
    .from("extractions")
    .update({ status: "approved", decided_at: now })
    .eq("id", id);
  if (e2) throw new Error(`승인 상태를 저장하지 못했어요: ${e2.message}`);

  return {
    sessions: okSessions.length,
    rules: okRules.length,
    programs: okPrograms.length,
    skipped,
    changes,
  };
}

export async function rejectExtraction(id: string): Promise<void> {
  const { error } = await db()
    .from("extractions")
    .update({ status: "rejected", decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending");
  if (error) throw new Error(`반려 상태를 저장하지 못했어요: ${error.message}`);
}
