// 승인된 일정을 DB에서 읽는다. 서버에서만 쓴다.
import { db, type ScheduleData } from "@/lib/db";

export async function loadSchedule(): Promise<ScheduleData> {
  const client = db();
  const [sessions, rules, programs] = await Promise.all([
    client
      .from("exam_sessions")
      .select("exam, round, campus, registration_start, registration_deadline, test_dates, score_release_date")
      .order("registration_deadline", { ascending: true }),
    client.from("rolling_rules").select("exam, register_lead_days, result_days"),
    client
      .from("programs")
      .select("title, apply_from, apply_to, class_from, class_to")
      .order("apply_to", { ascending: true }),
  ]);
  const failed = sessions.error ?? rules.error ?? programs.error;
  if (failed) throw new Error(`일정을 가져오지 못했어요: ${failed.message}`);
  return {
    sessions: sessions.data ?? [],
    rules: rules.data ?? [],
    programs: programs.data ?? [],
  };
}

/** 한국 시간 기준 오늘 날짜 (YYYY-MM-DD) */
export function todayInKorea(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}
