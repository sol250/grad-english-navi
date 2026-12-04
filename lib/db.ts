// 서버에서만 쓰는 DB 연결. 비밀 키를 쓰므로 브라우저 코드에서 불러오면 안 된다.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function dbConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function db(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("DB 연결 정보가 설정되지 않았어요.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type SessionRow = {
  exam: string;
  round: string;
  campus: string | null;
  registration_start: string | null;
  registration_deadline: string;
  test_dates: string[];
  score_release_date: string;
};

export type RollingRuleRow = {
  exam: string;
  register_lead_days: number | null;
  result_days: number;
};

export type ProgramRow = {
  title: string;
  apply_from: string;
  apply_to: string;
  class_from: string;
  class_to: string;
  /** AI가 읽은 공지 주소 (붙여넣은 본문에서 읽었으면 없음) */
  source_url: string | null;
};

export type ScheduleData = {
  sessions: SessionRow[];
  rules: RollingRuleRow[];
  programs: ProgramRow[];
  /**
   * 매일 자동 점검이 공지를 마지막으로 읽는 데 성공한 시각 (ISO). 한 번도 성공하지 못했으면 null.
   * official: 시험 주관사 사이트, school: 학교 공지.
   */
  checked?: { official: string | null; school: string | null };
};
