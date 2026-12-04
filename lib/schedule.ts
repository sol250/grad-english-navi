// 승인된 일정을 DB에서 읽는다. 서버에서만 쓴다.
import { db, type ScheduleData } from "@/lib/db";

export async function loadSchedule(): Promise<ScheduleData> {
  const client = db();
  const [sessions, rules, programs, sources] = await Promise.all([
    client
      .from("exam_sessions")
      .select("exam, round, campus, registration_start, registration_deadline, test_dates, score_release_date")
      .order("registration_deadline", { ascending: true }),
    client.from("rolling_rules").select("exam, register_lead_days, result_days"),
    client
      .from("programs")
      .select("title, apply_from, apply_to, class_from, class_to, extractions(source_url)")
      .order("apply_to", { ascending: true }),
    client.from("sources").select("url, last_checked_at, last_error").eq("auto_check", true),
  ]);
  const failed = sessions.error ?? rules.error ?? programs.error;
  if (failed) throw new Error(`일정을 가져오지 못했어요: ${failed.message}`);
  // 마지막 확인 시각은 읽기에 성공한 공지만 센다. 이 조회가 실패해도 일정은 그대로 돌려준다.
  const latest = (school: boolean): string | null => {
    const times = (sources.data ?? [])
      .filter((s) => !s.last_error && s.last_checked_at && String(s.url).includes("gachon.ac.kr") === school)
      .map((s) => s.last_checked_at as string)
      .sort();
    return times.at(-1) ?? null;
  };
  return {
    checked: { official: latest(false), school: latest(true) },
    sessions: sessions.data ?? [],
    rules: rules.data ?? [],
    programs: (programs.data ?? []).map((p) => {
      // 연결된 추출 기록에서 공지 주소를 꺼낸다 (하나 또는 배열로 온다).
      const from = (p as { extractions?: unknown }).extractions;
      const one = (Array.isArray(from) ? from[0] : from) as { source_url?: string | null } | null | undefined;
      return {
        title: p.title,
        apply_from: p.apply_from,
        apply_to: p.apply_to,
        class_from: p.class_from,
        class_to: p.class_to,
        source_url: one?.source_url ?? null,
      };
    }),
  };
}

/** 한국 시간 기준 오늘 날짜 (YYYY-MM-DD) */
export function todayInKorea(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}
