// 공지 페이지를 가져와 글자만 남긴다. 표는 줄과 칸 구분을 유지한다.
import { createHash } from "node:crypto";

/** 한 번에 AI에게 보낼 수 있는 본문 길이. 넘으면 잘라 보내지 않고 오류로 알린다. */
export const MAX_NOTICE_CHARS = 60000;

export type NoticeText = {
  text: string;
  /** 변경 감지용 해시 (본문 글자 기준) */
  hash: string;
};

export class NoticeError extends Error {}

export function htmlToText(html: string): string {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  // 스크립트를 먼저 지운다. 스크립트 안의 글자에 "</head>" 같은 태그가 들어 있으면
  // 다른 태그를 지울 때 본문까지 같이 잘려 나간다. 태그 이름은 정확히 일치할 때만 지운다
  // ("<head" 가 "<header" 에 걸리지 않게).
  s = s.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ");
  s = s.replace(/<(noscript|svg|head|nav|header|footer)\b[\s\S]*?<\/\1\s*>/gi, " ");
  // 조회수는 읽을 때마다 올라간다. 남겨 두면 매일 "공지가 바뀌었다"고 잘못 잡는다.
  s = s.replace(/<dt\b[^>]*>\s*조회수?\s*<\/dt>\s*<dd\b[^>]*>[\s\S]*?<\/dd>/gi, " ");
  // 표의 줄에 붙은 class 는 남긴다. 화면 글자 없이 class 로만 시험 종류를 구분하는
  // 일정표가 있다 (예: TOEIC Speaking 사이트의 speaking / writing 행).
  s = s.replace(
    /<tr\b[^>]*?\bclass\s*=\s*["']([^"']+)["'][^>]*>/gi,
    (_, cls: string) => ` [행 구분: ${cls.replace(/\s+/g, " ").trim()}] `,
  );
  // 표: 칸은 " | ", 줄은 줄바꿈
  s = s.replace(/<\/(td|th)>/gi, " | ");
  s = s.replace(/<\/(tr|p|div|li|h[1-6]|table|ul|ol|section|article)>/gi, "\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
  return s
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").replace(/( \| )+$/g, "").trim())
    .filter((line) => line !== "" && line !== "|")
    .join("\n");
}

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function toNoticeText(raw: string): NoticeText {
  const text = raw.trim();
  if (text.length < 30) {
    throw new NoticeError(
      "본문에서 글자를 거의 찾지 못했어요. 공지가 이미지로만 되어 있으면 내용을 직접 붙여넣어 주세요.",
    );
  }
  if (text.length > MAX_NOTICE_CHARS) {
    throw new NoticeError(
      `본문이 너무 길어요 (${text.length.toLocaleString()}자). 일정이 나온 부분만 복사해서 붙여넣어 주세요.`,
    );
  }
  return { text, hash: hashText(text) };
}

export async function fetchNotice(url: string): Promise<NoticeText> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new NoticeError("주소 형식이 올바르지 않아요.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new NoticeError("http 또는 https 주소만 넣을 수 있어요.");
  }
  let res: Response;
  try {
    res = await fetch(parsed, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; notice-reader)", Accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
  } catch {
    throw new NoticeError("페이지를 가져오지 못했어요. 본문을 직접 붙여넣어 주세요.");
  }
  if (!res.ok) {
    throw new NoticeError(`페이지가 ${res.status} 오류를 돌려줬어요. 본문을 직접 붙여넣어 주세요.`);
  }
  return toNoticeText(htmlToText(await res.text()));
}
