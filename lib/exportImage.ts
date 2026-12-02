// 일정표를 PNG 이미지로 저장한다. 외부 라이브러리 없이 캔버스에 직접 그린다.

export type ImageSection = {
  name: string;
  note: string;
  items: { label: string; dateText: string; dday: string; hint: string; accent?: boolean }[];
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

export function saveScheduleImage(data: ScheduleImage): void {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const inner = W - PAD * 2;

  // 1차: 높이 계산 (같은 글꼴로 줄바꿈을 먼저 구한다)
  ctx.font = `28px ${FONT}`;
  const noteLines = data.sections.map((s) => wrap(ctx, s.note, inner - 64));
  ctx.font = `24px ${FONT}`;
  const hintLines = data.sections.map((s) => s.items.map((it) => wrap(ctx, it.hint, inner - 150)));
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
  ctx.fillText("내 졸업인증 일정", PAD, 96);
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
    ctx.beginPath();
    ctx.roundRect(PAD - 24, top, inner + 48, h, 28);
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
      const dotY = cy + 30;
      ctx.fillStyle = it.accent ? "#1d4ed8" : "#ffffff";
      ctx.strokeStyle = "#1d4ed8";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(PAD + 28, dotY, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = it.accent ? "#1e40af" : "#0f172a";
      ctx.font = `bold 32px ${FONT}`;
      ctx.fillText(it.label, PAD + 70, cy + 42);

      ctx.font = `bold 30px ${FONT}`;
      ctx.fillStyle = "#1d4ed8";
      const ddayW = ctx.measureText(it.dday).width;
      ctx.fillText(it.dday, W - PAD - 8 - ddayW, cy + 42);
      ctx.font = `30px ${FONT}`;
      ctx.fillStyle = "#334155";
      const dateW = ctx.measureText(it.dateText).width;
      ctx.fillText(it.dateText, W - PAD - 8 - ddayW - 20 - dateW, cy + 42);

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

  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = data.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, "image/png");
}
