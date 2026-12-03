// 메일 발송 (Resend). 서버에서만 쓴다.

export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

/** 보내는 사람. 도메인을 인증하기 전에는 Resend 기본 주소만 쓸 수 있다. */
function fromAddress(): string {
  return process.env.MAIL_FROM || "졸업영어 내비 <onboarding@resend.dev>";
}

export type MailResult = { ok: true } | { ok: false; error: string };

export async function sendMail(input: {
  to: string;
  subject: string;
  /** 줄 단위 본문. 빈 문자열은 문단 사이 빈 줄이 된다. */
  lines: string[];
  /** 본문 아래에 붙는 버튼 링크 */
  button?: { label: string; url: string };
}): Promise<MailResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: "메일 설정이 아직 완료되지 않았습니다." };

  const text =
    input.lines.join("\n") + (input.button ? `\n\n${input.button.label}: ${input.button.url}` : "");
  const html =
    `<div style="font-family:sans-serif;font-size:15px;line-height:1.7;color:#0f172a">` +
    input.lines.map((l) => (l === "" ? "<br>" : `<div>${escapeHtml(l)}</div>`)).join("") +
    (input.button
      ? `<p style="margin-top:20px"><a href="${escapeHtml(input.button.url)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:bold">${escapeHtml(input.button.label)}</a></p>`
      : "") +
    `<p style="margin-top:24px;font-size:12px;color:#64748b">기준 점수와 시험 일정은 실제와 다를 수 있습니다. 기준과 마감은 반드시 학교·시험 공식 공지에서 직접 확인하세요.</p>` +
    `</div>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromAddress(), to: [input.to], subject: input.subject, html, text }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    return { ok: false, error: body?.message ?? `메일 서버에서 ${res.status} 오류가 발생했습니다.` };
  } catch {
    return { ok: false, error: "메일 서버에 연결하지 못했습니다." };
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
