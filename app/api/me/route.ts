import { dbConfigured } from "@/lib/db";
import {
  cleanProgress,
  saveProgress,
  setUnsubscribed,
  subscriberByToken,
  toMyInfo,
} from "@/lib/subscribers";

function fail(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

const NOT_FOUND = "링크가 올바르지 않습니다. 메일로 받은 링크를 다시 열어 주세요.";

/** 개인 링크의 토큰으로 내 정보를 읽는다. */
export async function GET(request: Request) {
  if (!dbConfigured()) return fail(503, "지금은 내 일정을 열 수 없습니다.");
  const token = new URL(request.url).searchParams.get("token") ?? "";
  try {
    const sub = await subscriberByToken(token);
    if (!sub) return fail(404, NOT_FOUND);
    return Response.json(toMyInfo(sub));
  } catch (error) {
    return fail(500, error instanceof Error ? error.message : "내 정보를 가져오지 못했습니다.");
  }
}

type Body = { token?: string; progress?: unknown; unsubscribe?: boolean };

/** 진행 체크를 저장하거나 알림을 끄고 켠다. */
export async function POST(request: Request) {
  if (!dbConfigured()) return fail(503, "지금은 저장할 수 없습니다.");
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return fail(400, "요청 형식이 올바르지 않습니다.");
  }
  try {
    const sub = await subscriberByToken(body.token ?? "");
    if (!sub) return fail(404, NOT_FOUND);
    if (body.progress !== undefined) {
      sub.progress = cleanProgress(body.progress, sub.exams);
      await saveProgress(sub.id, sub.progress);
    }
    if (typeof body.unsubscribe === "boolean") {
      await setUnsubscribed(sub.id, body.unsubscribe);
      sub.unsubscribed_at = body.unsubscribe ? "off" : null;
    }
    return Response.json(toMyInfo(sub));
  } catch (error) {
    return fail(500, error instanceof Error ? error.message : "저장하지 못했습니다.");
  }
}
