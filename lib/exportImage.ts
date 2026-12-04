// 일정표를 PNG 이미지로 저장한다. 외부 라이브러리 없이 캔버스에 직접 그린다.
import type { DdayTone } from "@/lib/plan";

export type ImageSection = {
  name: string;
  note: string;
  items: {
    label: string;
    dateText: string;
    /** 날짜 옆 알약 (디데이 또는 "지남"). 없으면 날짜만 그린다 */
    pill: { text: string; tone: DdayTone } | null;
    hint: string;
    accent?: boolean;
  }[];
};

/** 알약의 [바탕색, 글자색]. 화면의 알약과 같은 색이다. */
const PILL_COLOR: Record<DdayTone, [string, string]> = {
  red: ["#fee2e2", "#b91c1c"],
  orange: ["#ffedd5", "#9a3412"],
  blue: ["#dbeafe", "#1e40af"],
  past: ["#f1f5f9", "#64748b"],
};

export type ScheduleImage = {
  subtitle: string;
  sections: ImageSection[];
  footer: string[];
  fileName: string;
};

const W = 1080;
const PAD = 64;
const FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** 모서리가 둥근 사각형. roundRect가 없는 구형 브라우저(iOS 15 이하 등)에서도 그려지게 한다. */
function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawSchedule(data: ScheduleImage): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const inner = W - PAD * 2;

  // 1차: 높이 계산 (같은 글꼴로 줄바꿈을 먼저 구한다)
  ctx.font = `28px ${FONT}`;
  const noteLines = data.sections.map((s) => wrap(ctx, s.note, inner - 64));
  ctx.font = `24px ${FONT}`;
  // 설명에 줄바꿈이 있으면 줄마다 따로 접는다.
  const hintLines = data.sections.map((s) =>
    s.items.map((it) => it.hint.split("\n").flatMap((line) => wrap(ctx, line, inner - 150))),
  );
  const footerLines = data.footer.flatMap((f) => wrap(ctx, f, inner));

  let height = 230;
  data.sections.forEach((s, i) => {
    height += 96 + noteLines[i].length * 40 + 24;
    s.items.forEach((_, j) => {
      height += 56 + hintLines[i][j].length * 34 + 22;
    });
    height += 32;
  });
  height += 8 + footerLines.length * 36 + PAD;

  canvas.width = W;
  canvas.height = height;

  // 2차: 그리기
  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(0, 0, W, height);
  ctx.fillStyle = "#1d4ed8";
  ctx.fillRect(0, 0, W, 190);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold 52px ${FONT}`;
  ctx.fillText("내 외국어졸업인증 일정", PAD, 96);
  ctx.font = `30px ${FONT}`;
  ctx.fillText(data.subtitle, PAD, 150);

  let y = 230;
  data.sections.forEach((s, i) => {
    const top = y;
    let h = 96 + noteLines[i].length * 40 + 24;
    s.items.forEach((_, j) => {
      h += 56 + hintLines[i][j].length * 34 + 22;
    });
    ctx.fillStyle = "#ffffff";
    roundedRect(ctx, PAD - 24, top, inner + 48, h, 28);
    ctx.fill();

    ctx.fillStyle = "#0f172a";
    ctx.font = `bold 40px ${FONT}`;
    ctx.fillText(s.name, PAD + 8, top + 66);
    ctx.fillStyle = "#475569";
    ctx.font = `28px ${FONT}`;
    let cy = top + 96;
    noteLines[i].forEach((ln) => {
      cy += 40;
      ctx.fillText(ln, PAD + 8, cy - 8);
    });
    cy += 24;

    s.items.forEach((it, j) => {
      const past = it.pill?.tone === "past";
      const dotY = cy + 30;
      ctx.fillStyle = past ? "#cbd5e1" : it.accent ? "#1d4ed8" : "#ffffff";
      ctx.strokeStyle = past ? "#cbd5e1" : "#1d4ed8";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(PAD + 28, dotY, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = past ? "#94a3b8" : it.accent ? "#1e40af" : "#0f172a";
      ctx.font = `bold 32px ${FONT}`;
      ctx.fillText(it.label, PAD + 70, cy + 42);

      // 오른쪽 끝부터: 알약(있을 때만), 그 왼쪽에 날짜
      let right = W - PAD - 8;
      if (it.pill) {
        ctx.font = `bold 26px ${FONT}`;
        const pw = ctx.measureText(it.pill.text).width + 36;
        const [bg, fg] = PILL_COLOR[it.pill.tone];
        ctx.fillStyle = bg;
        roundedRect(ctx, right - pw, cy + 11, pw, 44, 22);
        ctx.fill();
        ctx.fillStyle = fg;
        ctx.fillText(it.pill.text, right - pw + 18, cy + 42);
        right -= pw + 16;
      }
      ctx.font = `${past ? "" : "bold "}30px ${FONT}`;
      ctx.fillStyle = past ? "#94a3b8" : "#1e293b";
      ctx.fillText(it.dateText, right - ctx.measureText(it.dateText).width, cy + 42);

      ctx.fillStyle = "#64748b";
      ctx.font = `24px ${FONT}`;
      let hy = cy + 56;
      hintLines[i][j].forEach((ln) => {
        hy += 34;
        ctx.fillText(ln, PAD + 70, hy - 6);
      });
      cy = hy + 22;
    });
    y = top + h + 32;
  });

  y += 8;
  ctx.fillStyle = "#92400e";
  ctx.font = `24px ${FONT}`;
  footerLines.forEach((ln) => {
    y += 36;
    ctx.fillText(ln, PAD, y);
  });

  return canvas;
}

export type MadeImage = { blob: Blob; dataUrl: string; fileName: string };

/**
 * 일정표 이미지를 만든다. 만들지 못하면 null.
 * 기다림 없이 바로 만든다. 아이폰은 버튼을 누른 직후에만 공유 창을 열 수 있어서,
 * 중간에 기다리는 단계가 있으면 공유 창이 막힐 수 있다.
 */
export function makeScheduleImage(data: ScheduleImage): MadeImage | null {
  try {
    const canvas = drawSchedule(data);
    if (!canvas) return null;
    const dataUrl = canvas.toDataURL("image/png");
    const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { blob: new Blob([bytes], { type: "image/png" }), dataUrl, fileName: data.fileName };
  } catch {
    return null;
  }
}

/** 아이폰·아이패드인지. 웹에서 사진첩에 바로 저장할 수 없어 공유 창을 거쳐야 한다. */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** 휴대폰·태블릿인지. 이런 기기의 브라우저(특히 앱 안 브라우저)는 파일 내려받기가 막힌 경우가 많다. */
export function isMobileDevice(): boolean {
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** 카카오톡·네이버·인스타그램 같은 앱 안에서 열린 브라우저인지. 이런 곳은 파일 내려받기가 막혀 있다. */
export function isInAppBrowser(): boolean {
  return /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);
}

/** 카카오톡 안에서 열린 브라우저인지. 여기서는 이미지를 길게 눌러도 저장되지 않는 경우가 있다. */
export function isKakaoTalk(): boolean {
  return /KAKAOTALK/i.test(navigator.userAgent);
}

/** 파일로 내려받는다. */
export function downloadImage(img: MadeImage): void {
  const url = URL.createObjectURL(img.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = img.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function asFile(img: MadeImage): File {
  return new File([img.blob], img.fileName, { type: "image/png" });
}

/** 기기의 공유 창(사진에 저장, 카카오톡 등)을 열 수 있는지. */
export function canShareImage(img: MadeImage): boolean {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [asFile(img)] });
  } catch {
    return false;
  }
}

/** 공유 창을 연다. 열지 못하면 false. 사용자가 닫은 경우는 실패로 보지 않는다. */
export async function shareImage(img: MadeImage): Promise<boolean> {
  try {
    await navigator.share({ files: [asFile(img)] });
    return true;
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError";
  }
}
