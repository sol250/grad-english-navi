// 운영자 알림. 승인 대기가 새로 생기면 메일로 알린다. 서버에서만 쓴다.
import { db } from "@/lib/db";
import { sendMail } from "@/lib/mail";

/** none: 새 대기 없음, skipped: 받는 주소 미설정, sent: 보냄, failed: 보내지 못함 */
export type OperatorNotice = "none" | "skipped" | "sent" | "failed";

/**
 * 자동 점검에서 승인 대기가 새로 생겼으면 운영자에게 한 번 알린다.
 * 받는 주소는 OPERATOR_EMAIL. 설정돼 있지 않으면 보내지 않는다.
 */
export async function notifyOperator(
  fresh: { url: string; allOk: boolean }[],
  baseUrl: string,
): Promise<OperatorNotice> {
  if (fresh.length === 0) return "none";
  const to = process.env.OPERATOR_EMAIL;
  if (!to) return "skipped";

  // 쌓여 있는 대기 건수. 세지 못해도 메일은 보낸다.
  let waiting: number | null = null;
  try {
    const { count } = await db()
      .from("extractions")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending");
    waiting = count;
  } catch {
    waiting = null;
  }

  const result = await sendMail({
    to,
    subject: `[졸업영어 내비] 승인 대기 ${fresh.length}건이 새로 생겼습니다`,
    lines: [
      "공지 내용이 바뀌어 AI가 일정을 다시 읽었습니다.",
      "승인하기 전에는 학생 화면에 반영되지 않습니다.",
      "",
      ...fresh.map((f) => `· ${f.url} (${f.allOk ? "자동 검사 통과" : "확인이 필요한 항목 있음"})`),
      ...(waiting !== null ? ["", `지금 승인 대기는 모두 ${waiting}건입니다.`] : []),
    ],
    button: { label: "관리자 화면 열기", url: `${baseUrl}/admin` },
  });
  return result.ok ? "sent" : "failed";
}
