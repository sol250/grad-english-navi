// 알림을 등록한 학생. 서버에서만 쓴다.
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { PROGRESS_STEPS, type Choices, type MyInfo, type Progress } from "@/lib/progress";

export type Subscriber = {
  id: string;
  email: string;
  token: string;
  admission_year: number;
  dept: string | null;
  term_id: string;
  exams: string[];
  progress: Progress;
  unsubscribed_at: string | null;
};

const COLUMNS = "id, email, token, admission_year, dept, term_id, exams, progress, unsubscribed_at";

/**
 * 알림을 등록한다. 같은 이메일로 다시 등록하면 새로 만들지 않고 내용을 바꾼다
 * (개인 링크와 진행 체크는 그대로 남는다).
 */
export async function registerSubscriber(input: {
  email: string;
  admissionYear: number;
  dept: string | null;
  termId: string;
  exams: string[];
  /** 화면에서 직접 고른 회차 */
  choices: Choices;
}): Promise<Subscriber> {
  const client = db();
  const existing = await client
    .from("subscribers")
    .select("id, progress")
    .eq("email", input.email)
    .order("created_at", { ascending: true })
    .limit(1);
  if (existing.error) throw new Error(`등록 정보를 확인하지 못했습니다: ${existing.error.message}`);

  // 진행 체크는 그대로 두고, 고른 회차만 이번 등록 내용으로 바꾼다.
  const before = cleanProgress(existing.data[0]?.progress, input.exams);
  const progress: Progress = {};
  for (const exam of input.exams) {
    const steps = { ...before[exam] };
    const round = input.choices[exam];
    // 다른 회차로 바꿨으면 예전 회차의 체크는 지운다. 회차가 처음 기록되는 경우는 체크를 그대로 둔다.
    if (round && steps.round && round !== steps.round) progress[exam] = { round };
    else progress[exam] = round ? { ...steps, round } : steps;
    if (Object.keys(progress[exam]).length === 0) delete progress[exam];
  }
  const settings = {
    admission_year: input.admissionYear,
    dept: input.dept,
    term_id: input.termId,
    exams: input.exams,
    progress,
    unsubscribed_at: null,
  };

  const query =
    existing.data.length > 0
      ? client.from("subscribers").update(settings).eq("id", existing.data[0].id)
      : client
          .from("subscribers")
          .insert({ ...settings, email: input.email, token: randomBytes(24).toString("base64url") });
  const { data, error } = await query.select(COLUMNS).single();
  if (error) throw new Error(`알림을 등록하지 못했습니다: ${error.message}`);
  return data as Subscriber;
}

export async function subscriberByToken(token: string): Promise<Subscriber | null> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const { data, error } = await db()
    .from("subscribers")
    .select(COLUMNS)
    .eq("token", token)
    .maybeSingle();
  if (error) throw new Error(`내 정보를 가져오지 못했습니다: ${error.message}`);
  return (data as Subscriber | null) ?? null;
}

export async function activeSubscribers(): Promise<Subscriber[]> {
  const { data, error } = await db()
    .from("subscribers")
    .select(COLUMNS)
    .is("unsubscribed_at", null);
  if (error) throw new Error(`등록된 학생 목록을 가져오지 못했습니다: ${error.message}`);
  return data as Subscriber[];
}

/** 받은 값에서 아는 시험·아는 단계의 true/false 만 남긴다. */
export function cleanProgress(raw: unknown, exams: string[]): Progress {
  const out: Progress = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const exam of exams) {
    const steps = (raw as Record<string, unknown>)[exam];
    if (typeof steps !== "object" || steps === null) continue;
    for (const step of PROGRESS_STEPS) {
      if ((steps as Record<string, unknown>)[step] === true) {
        out[exam] = { ...out[exam], [step]: true };
      }
    }
    const round = (steps as Record<string, unknown>).round;
    if (typeof round === "string" && round.length > 0 && round.length <= 100) {
      out[exam] = { ...out[exam], round };
    }
  }
  return out;
}

/** 등록할 때 받은 회차 선택에서 아는 시험의 글자 값만 남긴다. */
export function cleanChoices(raw: unknown, exams: string[]): Choices {
  const out: Choices = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const exam of exams) {
    const round = (raw as Record<string, unknown>)[exam];
    if (typeof round === "string" && round.length > 0 && round.length <= 100) out[exam] = round;
  }
  return out;
}

export async function saveProgress(id: string, progress: Progress): Promise<void> {
  const { error } = await db().from("subscribers").update({ progress }).eq("id", id);
  if (error) throw new Error(`진행 상황을 저장하지 못했습니다: ${error.message}`);
}

export async function setUnsubscribed(id: string, off: boolean): Promise<void> {
  const { error } = await db()
    .from("subscribers")
    .update({ unsubscribed_at: off ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw new Error(`알림 설정을 저장하지 못했습니다: ${error.message}`);
}

function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  if (!domain) return "***";
  return `${name.slice(0, 2)}${"*".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

export function toMyInfo(s: Subscriber): MyInfo {
  return {
    email: maskEmail(s.email),
    admissionYear: s.admission_year,
    dept: s.dept,
    termId: s.term_id,
    exams: s.exams,
    progress: s.progress ?? {},
    unsubscribed: s.unsubscribed_at !== null,
  };
}

/** 같은 알림을 두 번 보내지 않게 기록한다. 이미 보낸 알림이면 false. */
export async function claimNotification(
  subscriberId: string,
  kind: string,
  targetKey: string,
): Promise<boolean> {
  const { error } = await db()
    .from("notification_log")
    .insert({ subscriber_id: subscriberId, kind, target_key: targetKey });
  if (!error) return true;
  if (error.code === "23505") return false; // 이미 보낸 알림
  throw new Error(`알림 기록을 저장하지 못했습니다: ${error.message}`);
}

/** 메일 발송이 실패했을 때 기록을 지워 다음 날 다시 시도하게 한다. */
export async function releaseNotification(
  subscriberId: string,
  kind: string,
  targetKey: string,
): Promise<void> {
  await db()
    .from("notification_log")
    .delete()
    .eq("subscriber_id", subscriberId)
    .eq("kind", kind)
    .eq("target_key", targetKey);
}
