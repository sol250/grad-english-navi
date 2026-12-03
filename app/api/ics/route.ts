import { icsText, readIcsPayload } from "@/lib/calendar";
import { baseUrlOf } from "@/lib/reminders";

/**
 * 캘린더 파일(.ics). 아이폰·삼성 캘린더는 이 파일 하나로 일정을 한 번에 넣을 수 있다.
 * 화면이 보낸 제목·날짜만으로 만들고, 아무것도 저장하지 않는다.
 */
export async function GET(request: Request) {
  const d = new URL(request.url).searchParams.get("d") ?? "";
  if (d.length === 0 || d.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(d)) {
    return new Response("잘못된 요청입니다.", { status: 400 });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(d, "base64url").toString("utf8"));
  } catch {
    return new Response("잘못된 요청입니다.", { status: 400 });
  }
  const payload = readIcsPayload(raw);
  if (!payload) return new Response("잘못된 요청입니다.", { status: 400 });

  const backUrl = payload.back ? `${baseUrlOf(request)}/?${payload.back}` : "";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return new Response(icsText(payload.events, backUrl, stamp), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="grad-english.ics"',
      "Cache-Control": "no-store",
    },
  });
}
