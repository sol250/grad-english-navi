import Anthropic from "@anthropic-ai/sdk";
import { isAdmin } from "@/lib/adminAuth";
import { checkExtraction } from "@/lib/ai/checks";
import { ExtractionRefused, extractSchedule } from "@/lib/ai/extract";
import { NoticeError, fetchNotice, toNoticeText } from "@/lib/ai/fetchNotice";
import { saveExtraction, upsertSource } from "@/lib/ai/store";
import { dbConfigured } from "@/lib/db";

export const maxDuration = 120;

type Body = { url?: string; text?: string };

function fail(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  if (!isAdmin(request)) return fail(401, "운영자 비밀 문자열이 맞지 않아요.");

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return fail(400, "요청 형식이 올바르지 않아요.");
  }
  const url = body.url?.trim() ?? "";
  const pasted = body.text?.trim() ?? "";
  if (!url && !pasted) return fail(400, "공지 주소나 본문 중 하나를 넣어 주세요.");

  try {
    // 본문을 붙여넣었으면 그것을 쓰고, 아니면 주소에서 가져온다.
    const notice = pasted ? toNoticeText(pasted) : await fetchNotice(url);
    // 한국 시간 기준 오늘 날짜 (YYYY-MM-DD)
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
    const result = await extractSchedule(notice.text, url || "운영자가 붙여넣은 본문", today);
    const checked = checkExtraction(result, notice.text);

    // DB가 연결돼 있으면 승인 대기 상태로 저장한다. 주소로 가져온 공지는 매일 확인 대상에 등록한다.
    let extractionId: string | null = null;
    if (dbConfigured()) {
      const sourceId = url && !pasted ? await upsertSource(url, notice.hash, true) : null;
      extractionId = await saveExtraction({
        sourceId,
        sourceUrl: url || null,
        sourceHash: notice.hash,
        result,
        checked,
      });
    }
    return Response.json({
      id: extractionId,
      source: { url: url || null, chars: notice.text.length, hash: notice.hash, pasted: Boolean(pasted) },
      result,
      checked,
    });
  } catch (error) {
    if (error instanceof NoticeError) return fail(422, error.message);
    if (error instanceof ExtractionRefused) return fail(422, error.message);
    if (error instanceof Anthropic.AuthenticationError) {
      return fail(500, "Claude API 키가 올바르지 않아요.");
    }
    if (error instanceof Anthropic.RateLimitError) {
      return fail(429, "AI 요청이 몰려 있어요. 잠시 뒤에 다시 시도해 주세요.");
    }
    if (error instanceof Anthropic.APIError) {
      return fail(502, `AI 호출이 실패했어요 (${error.status ?? "연결 오류"}).`);
    }
    return fail(500, error instanceof Error ? error.message : "알 수 없는 오류가 났어요.");
  }
}
