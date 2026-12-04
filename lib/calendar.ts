// 캘린더에 넣을 일정. 화면(고르는 목록)과 서버(.ics 파일)가 같은 값을 쓴다.
import type { AltProgram } from "@/lib/data";
import {
  MOCK_AUTO_HINT,
  altTimelineItems,
  deadlines,
  timelineItems,
  type ExamPlan,
  type TimelineItem,
} from "@/lib/plan";

export type CalEvent = {
  /** 캘린더에 보이는 제목 (예: "OPIc 접수 마감") */
  title: string;
  /** YYYY-MM-DD. 캘린더에는 이 날 오전 9시 일정으로 넣는다 */
  date: string;
  /** 일정 설명에 들어갈 한 줄. 없으면 빈 글자 */
  note: string;
};

const REGISTER = new Set(["접수 마감", "신청 마감", "접수 기한"]);
const TEST = new Set(["시험일", "응시 기한"]);
const SCORE = new Set(["성적 발표", "성적 공개"]);

/** 일정 설명: 그 줄의 안내(선착순, 입금기한 등)와 바로 갈 주소를 한 줄로 */
function noteOf(it: TimelineItem): string {
  const hint = it.hint.split("\n").join(" · ");
  if (!it.link) return hint;
  const link = `${it.link.label.replace(" 바로가기", "")}: ${it.link.url}`;
  return hint ? `${hint} · ${link}` : link;
}

/**
 * 고른 일정에서 캘린더에 넣을 날짜를 뽑는다: 접수 마감, 시험일, 성적 발표일, 인증 신청 권장일.
 * 지난 날짜는 뺀다. 기한 없는 수시 응시는 날짜가 날마다 바뀌어 넣지 않는다 (메일 알림과 같은 규칙).
 */
export function calendarEvents(args: {
  plans: ExamPlan[];
  termId: string;
  alt: AltProgram | null;
  today: string;
}): CalEvent[] {
  const { plans, termId, alt, today } = args;
  const out: CalEvent[] = [];
  let needsApply = false;
  for (const plan of plans) {
    if (plan.exam.group !== "mock") needsApply = true;
    if (plan.rolling && !plan.last) continue;
    const mock = plan.exam.group === "mock";
    for (const it of timelineItems(plan, termId, null)) {
      if (SCORE.has(it.label)) {
        // 수시 응시의 성적 발표일은 "늦어도 이날 응시" 기준으로 계산한 날이라 넣지 않는다.
        if (plan.rolling) continue;
        out.push(
          mock
            ? {
                title: `${plan.exam.name} 성적 공개`,
                date: it.date,
                note: MOCK_AUTO_HINT,
              }
            : {
                title: `${plan.exam.name} 성적 발표 · 인증 신청`,
                date: it.date,
                note: "성적 확인 후 바로 신청 · 학사행정 > 외국어능력졸업인증신청 · 성적표 인쇄 후 사진·스캔 파일 첨부",
              },
        );
        continue;
      }
      if (!REGISTER.has(it.label) && !TEST.has(it.label)) continue;
      out.push({ title: `${plan.exam.name} ${it.label}`, date: it.date, note: noteOf(it) });
    }
  }
  if (alt) {
    for (const it of altTimelineItems(alt)) {
      if (it.label === "수업 종료") continue;
      out.push({ title: `대체프로그램 ${it.label}`, date: it.date, note: noteOf(it) });
    }
  }
  const { applyBy } = deadlines(termId);
  if (needsApply && applyBy) {
    out.push({
      title: "외국어졸업인증 신청 권장일",
      date: applyBy,
      note: "학사행정 > 외국어능력졸업인증신청",
    });
  }
  return out.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

function description(ev: CalEvent, backUrl: string): string {
  return [ev.note, backUrl ? `내 일정 다시 보기: ${backUrl}` : ""].filter(Boolean).join("\n");
}

// ---------- .ics 파일 (아이폰·삼성 캘린더) ----------

function escapeText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** 한 줄이 75바이트를 넘으면 접는다 (다음 줄은 빈칸 하나로 시작). */
function fold(line: string): string {
  const enc = new TextEncoder();
  const parts: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 73) {
      parts.push(cur);
      cur = " ";
      size = 1;
    }
    cur += ch;
    size += n;
  }
  parts.push(cur);
  return parts.join("\r\n");
}

function hash(text: string): string {
  let h = 5381;
  for (const ch of text) h = ((h * 33) ^ (ch.codePointAt(0) ?? 0)) >>> 0;
  return h.toString(36);
}

/**
 * 일정 전체를 담은 .ics 글자. 한국 시간 오전 9시(UTC 0시) 30분짜리 일정으로 넣고,
 * 3일 전과 당일에 알림이 울리게 한다. stamp 는 "YYYYMMDDTHHMMSSZ".
 */
export function icsText(events: CalEvent[], backUrl: string, stamp: string): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//grad-english-navi//KO",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  for (const ev of events) {
    const day = ev.date.replaceAll("-", "");
    const title = `[졸업영어] ${ev.title}`;
    lines.push(
      "BEGIN:VEVENT",
      // 같은 일정을 다시 받아도 겹쳐 생기지 않게, 제목과 날짜로 만든 고정 ID 를 쓴다.
      `UID:${day}-${hash(ev.title)}@grad-english-navi`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${day}T000000Z`,
      `DTEND:${day}T003000Z`,
      `SUMMARY:${escapeText(title)}`,
      `DESCRIPTION:${escapeText(description(ev, backUrl))}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText(`${title} 3일 전`)}`,
      "TRIGGER:-P3D",
      "END:VALARM",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText(title)}`,
      "TRIGGER:PT0M",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** 화면에서 .ics 주소에 담아 보내는 내용 */
export type IcsPayload = {
  /** [제목, 날짜, 설명] */
  e: [string, string, string][];
  /** 내 일정을 다시 여는 주소의 물음표 뒷부분 (학번·학과·고른 시험만 담긴다) */
  b: string;
};

/** 화면에서: .ics 파일을 받는 주소. 내용은 base64url 로 담는다. */
export function icsHref(events: CalEvent[], backQuery: string): string {
  const payload: IcsPayload = { e: events.map((ev) => [ev.title, ev.date, ev.note]), b: backQuery };
  let bin = "";
  for (const byte of new TextEncoder().encode(JSON.stringify(payload))) bin += String.fromCharCode(byte);
  const d = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `/api/ics?d=${d}`;
}

/** 서버에서: 주소로 받은 내용을 검사한다. 맞지 않으면 null. */
export function readIcsPayload(raw: unknown): { events: CalEvent[]; back: string } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { e, b } = raw as { e?: unknown; b?: unknown };
  // 시험 하나에 최대 3개(접수 마감, 시험일, 성적 발표)라, 여러 개를 고르면 30개를 넘을 수 있다.
  if (!Array.isArray(e) || e.length === 0 || e.length > 40) return null;
  const events: CalEvent[] = [];
  for (const row of e) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [title, date, note] = row as unknown[];
    if (typeof title !== "string" || title.length === 0 || title.length > 60) return null;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return null;
    if (typeof note !== "string" || note.length > 200) return null;
    events.push({ title, date, note });
  }
  const back = typeof b === "string" && b.length <= 800 && /^[A-Za-z0-9%=&._~+*-]*$/.test(b) ? b : "";
  return { events, back };
}
