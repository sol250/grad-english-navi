// 규칙 기반 계산. AI를 쓰지 않는다. (설계서 F1~F3)
import {
  ALT_PROGRAM_COMMON,
  CRITERIA,
  MOCK_REGISTER,
  PROCESSING_DAYS,
  SCORE_VALID_YEARS,
  certifyByOf,
  type AltProgram,
  type CriteriaRow,
  type CriterionKind,
  type Exam,
  type Session,
} from "./data";

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addYears(iso: string, years: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
}

/** b - a (일) */
export function diffDays(a: string, b: string): number {
  return Math.round(
    (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000,
  );
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export function formatDate(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAYS[d.getUTCDay()]})`;
}

/** 연도까지 포함한 날짜 (먼 날짜용) */
export function formatDateLong(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  return `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
}

/** 연도를 두 자리로 줄인 날짜 (26.12.27). 좁은 카드에 기간을 한 줄로 쓸 때 쓴다 */
export function formatDateShortYear(iso: string): string {
  return formatDateLong(iso).slice(2);
}

export function dday(today: string, target: string): string {
  const n = diffDays(today, target);
  if (n === 0) return "D-DAY";
  return n > 0 ? `D-${n}` : `D+${-n}`;
}

/** 디데이 알약의 색: 7일 이하 빨강, 14일 이하 주황, 그보다 멀면 파랑, 지난 날은 회색 */
export type DdayTone = "red" | "orange" | "blue" | "past";

export function ddayInfo(today: string, target: string): { text: string; tone: DdayTone } {
  const n = diffDays(today, target);
  if (n < 0) return { text: "지남", tone: "past" };
  return { text: n === 0 ? "D-DAY" : `D-${n}`, tone: n <= 7 ? "red" : n <= 14 ? "orange" : "blue" };
}

/**
 * 회차 이름에 날짜 말고 다른 정보가 있을 때만 돌려준다.
 * "제584회", "겨울방학 1차"는 그대로, "2026.12.06(일) 정기"처럼 날짜만 되풀이하는 이름은 null.
 */
export function roundLabel(round: string): string | null {
  const rest = round.replace(/[\d.\-/()\s]|[일월화수목금토]|회차|정기|년/g, "");
  return rest === "" ? null : round;
}

// ---------- F1. 내 기준 판정 ----------

/** 그 학번의 학과(전공) 목록. 기준표가 없는 학번이면 빈 배열. */
export function departmentsOf(year: number): string[] {
  return (CRITERIA[year] ?? []).map((r) => r.dept);
}

export type CriteriaResult =
  | { status: "unknown"; reason: string }
  | { status: "ok"; row: CriteriaRow };

export function judgeCriteria(year: number, dept: string | null): CriteriaResult {
  const rows = CRITERIA[year];
  if (!rows) {
    return {
      status: "unknown",
      reason: `${year}학번 기준표는 아직 확보하지 못했습니다.`,
    };
  }
  const row = rows.find((r) => r.dept === dept);
  if (!row) {
    return { status: "unknown", reason: "기준표에서 학과를 찾지 못했습니다." };
  }
  return { status: "ok", row };
}

/** 기준표 값에 단위를 붙여 읽기 좋게 만든다 ("이상"은 붙이지 않는다). */
export function criterionValue(row: CriteriaRow, kind: CriterionKind): string {
  const points = (v: string) => (/^\d+$/.test(v) ? `${v}점` : v);
  switch (kind) {
    case "toeic":
      return `${row.toeic}점`;
    case "toeicSpeaking":
      return row.toeicSpeaking;
    case "opic":
      return row.opic;
    case "toefl":
      return points(row.toefl);
    case "gtelp": {
      const m = /^Lv\.?\s*(\d)\s+(\d+)$/.exec(row.gtelp);
      return m ? `Level ${m[1]} · ${m[2]}점` : row.gtelp;
    }
    case "teps":
      return points(row.teps);
    case "ielts":
      return /^\d+$/.test(row.ielts) ? `${row.ielts}.0` : row.ielts;
    case "hsk":
      return "3급";
  }
}

/** 시험별 내 기준을 사람이 읽는 글자로 */
export function criterionFor(row: CriteriaRow, exam: Exam): string {
  return `${criterionValue(row, exam.criterion)} 이상`;
}

/** 이 학과에서 인정되는 시험인지 (HSK는 일부 학과에서 인정되지 않는다) */
export function examAllowed(row: CriteriaRow | null, exam: Exam): boolean {
  return exam.criterion !== "hsk" || row === null || row.hsk;
}

// ---------- F2·F3. 응시 가능 시험과 역산 일정 ----------

export function deadlines(termId: string): {
  /** 학사안내의 인증 기한. 졸업이 먼 경우 null */
  certifyBy: string | null;
  /** 처리 기간 여유를 둔 권장 신청일. 졸업이 먼 경우 null */
  applyBy: string | null;
} {
  // 목록에서 찾지 않고 학기 id 로 바로 계산한다. 선택지에서 사라진 지난 학기도 그대로 맞게 나온다.
  const certifyBy = certifyByOf(termId);
  if (!certifyBy) return { certifyBy: null, applyBy: null };
  return { certifyBy, applyBy: addDays(certifyBy, -PROCESSING_DAYS) };
}

export type ExamPlan = {
  exam: Exam;
  /** 권장 신청일 전에 성적이 나오는 회차 (빠른 순). 졸업이 먼 경우 지금 신청 가능한 회차 */
  feasible: Session[];
  /** 추천 회차: 가장 빠른 회차 (재응시 기회가 가장 많이 남는다) */
  recommended: Session | null;
  /** 마지막 기회 회차 */
  last: Session | null;
  /** 수시 응시형이면 true (회차 수 대신 기간으로 안내) */
  rolling: boolean;
  /** 이 졸업 학기에 맞는 회차가 아직 공지되지 않았는지 */
  notAnnounced: boolean;
  /** 승인된 일정이 아직 없는 시험인지 (기준과 공식 사이트만 안내) */
  noSchedule: boolean;
};

export function planExam(exam: Exam, termId: string, today: string): ExamPlan {
  const { applyBy } = deadlines(termId);
  const rule = exam.rolling;

  if (!rule && exam.sessions.length === 0) {
    return {
      exam,
      feasible: [],
      recommended: null,
      last: null,
      rolling: false,
      notAnnounced: false,
      noSchedule: true,
    };
  }

  if (!rule) {
    const open = exam.sessions.filter((s) => s.registrationDeadline >= today);
    const feasible = applyBy ? open.filter((s) => s.scoreReleaseDate <= applyBy) : open;
    // 공지된 마지막 회차가 기한보다 한참 앞에서 끝나면, 뒤 일정은 아직 공지 전이다.
    const lastKnown = exam.sessions[exam.sessions.length - 1];
    const notAnnounced =
      applyBy !== null && lastKnown !== undefined && diffDays(lastKnown.scoreReleaseDate, applyBy) > 60;
    return {
      exam,
      feasible,
      recommended: feasible[0] ?? null,
      last: feasible.length > 0 ? feasible[feasible.length - 1] : null,
      rolling: false,
      notAnnounced,
      noSchedule: false,
    };
  }

  // 수시 응시형: 가장 빠른 시험일과 가장 늦은 시험일을 규칙으로 계산.
  // 며칠 전까지 접수해야 하는지 모르면 시험일과 같은 날로 둔다 (일정표에서는 접수 줄을 뺀다).
  const lead = rule.registerLeadDays ?? 0;
  const toSession = (testDate: string, round: string): Session => ({
    round,
    registrationDeadline: addDays(testDate, -lead),
    testDate,
    scoreReleaseDate: addDays(testDate, rule.resultDays),
  });
  const earliestTest = addDays(today, lead);
  const earliest = toSession(earliestTest, "가장 빠른 응시");
  if (!applyBy) {
    return {
      exam,
      feasible: [earliest],
      recommended: earliest,
      last: null,
      rolling: true,
      notAnnounced: false,
      noSchedule: false,
    };
  }
  const latestTest = addDays(applyBy, -rule.resultDays);
  if (earliestTest > latestTest) {
    return {
      exam,
      feasible: [],
      recommended: null,
      last: null,
      rolling: true,
      notAnnounced: false,
      noSchedule: false,
    };
  }
  // 기한이 있으면 "늦어도 이날까지"를 기준으로 안내한다. 수시 응시는 날짜를 학생이 고르므로,
  // 넘기면 안 되는 마지막 날이 가장 쓸모 있는 정보다.
  const last = toSession(latestTest, "응시 기한");
  return {
    exam,
    feasible: [last],
    recommended: last,
    last,
    rolling: true,
    notAnnounced: false,
    noSchedule: false,
  };
}

/**
 * 학생이 고른 회차를 일정에 반영한다. 고르지 않았거나, 고른 회차가 더는 가능하지 않으면
 * (접수 마감이 지났거나 기한 전에 성적이 안 나오면) 가장 빠른 회차 그대로 둔다.
 * 수시 응시형은 회차가 없어 고를 수 없다.
 *
 * 접수를 끝냈다고 체크한 회차는 접수 마감이 지나도 그대로 보여 준다 (성적 발표 2주 뒤까지).
 * 그렇게 하지 않으면 접수한 다음 날부터 다음 회차 일정이 나온다.
 */
export function applyChoice(
  plan: ExamPlan,
  round: string | undefined,
  kept?: { today: string; registered: boolean },
): ExamPlan {
  if (!round || plan.rolling) return plan;
  const picked = plan.feasible.find((s) => s.round === round);
  if (picked) return { ...plan, recommended: picked };
  if (kept?.registered) {
    const mine = plan.exam.sessions.find(
      (s) => s.round === round && addDays(s.scoreReleaseDate, 14) >= kept.today,
    );
    if (mine) return { ...plan, recommended: mine };
  }
  return plan;
}

/** 시험 카드에 붙는 한 줄 상태 */
export function planBadge(plan: ExamPlan, hasDeadline: boolean): string {
  if (plan.noSchedule) return "일정 준비 중";
  if (plan.feasible.length === 0) {
    if (plan.notAnnounced) return "일정 공지 전";
    return hasDeadline ? "기한 전 성적 불가" : "신청 가능한 회차 없음";
  }
  if (plan.rolling) return "수시 응시";
  return hasDeadline ? `응시 기회 ${plan.feasible.length}회` : "현재 신청 가능";
}

/** 일정표 위에 붙는 한 줄 설명 */
export function planNote(plan: ExamPlan, hasDeadline: boolean): string {
  const rec = plan.recommended;
  // 고른 회차가 가능한 회차 중 몇 번째인지. 접수 마감이 지난(이미 접수한) 회차면 -1.
  const at = rec ? plan.feasible.indexOf(rec) : 0;
  if (!hasDeadline) {
    if (plan.rolling) return "수시 응시 · 원하는 날짜에 응시할 수 있습니다";
    if (at < 0) return "접수한 회차입니다";
    return at === 0 ? "현재 신청할 수 있는 가장 가까운 회차입니다" : "직접 선택한 회차입니다";
  }
  if (plan.rolling) {
    return plan.last ? `수시 응시 · 응시 기한 ${formatDate(plan.last.testDate)}` : "수시 응시";
  }
  // 이 회차 뒤에 남은 회차 수
  const retakes = rec
    ? plan.feasible.filter((s) => s.registrationDeadline > rec.registrationDeadline).length
    : 0;
  // 공지된 마지막 회차 뒤에 일정이 더 나올 수 있으면 "마지막 기회"라고 하지 않는다.
  if (retakes > 0) {
    return plan.notAnnounced
      ? `재응시 기회 ${retakes}회 · 이후 회차는 공지 전입니다`
      : `재응시 기회 ${retakes}회 · 마지막 기회 ${plan.last ? formatDate(plan.last.testDate) : ""}`;
  }
  return plan.notAnnounced
    ? "이후 회차는 아직 공지되지 않았습니다"
    : "재응시 기회가 없는 마지막 회차입니다";
}

export type TimelineItem = {
  label: string;
  date: string;
  /** 날짜 뒤에 붙는 말 (예: "부터"). 그날부터 할 수 있는 일에 쓴다 */
  dateSuffix?: string;
  /** 날짜 아래 작은 설명. 없으면 빈 글자. 줄바꿈(\n)을 넣으면 두 줄로 보인다 */
  hint: string;
  accent?: boolean;
  /** 그 줄에서 바로 갈 수 있는 바깥 페이지 (접수 사이트, 학교 공지) */
  link?: { label: string; url: string };
};

/**
 * 교내 모의시험 자동 인증 안내. 공지에 "시험 결과 3~5일 후 일괄 인증처리",
 * "일주일 내 자동 일괄처리"로 나와 있어 늦은 쪽인 일주일로 안내한다.
 */
export const MOCK_AUTO_HINT = "기준 충족 시 일주일 안에 자동 인증 (별도 신청 불필요)";

/**
 * 인증됐는지 확인하는 방법 (국제어학원 외국어졸업인증제 안내).
 * 직접 신청한 경우와 모의시험 자동 인증 모두 같은 곳에서 확인한다.
 */
export const CERT_CHECK = [
  // 360px 폰에서 줄마다 한 줄에 들어가는 길이로 나눈다.
  "학사행정 > 개인별학적사항조회",
  "졸업관련정보가 ‘인증대상자/인증’이면 완료",
  "신청 3~5일 뒤에 확인하세요.",
  "(모의시험은 성적 공개 일주일 뒤)",
];

/**
 * 교내 모의시험 신청 안내: 언제 열리는지와 선착순이라는 점. 마감일만 보고 기다리다
 * 자리가 없어 못 보는 일을 막는다. 규칙을 확인한 회차가 아니면 빈 글자.
 */
export function mockRegisterHint(examId: string, deadline: string): string {
  if (deadline > MOCK_REGISTER.validThrough) return "";
  const open = addDays(deadline, -MOCK_REGISTER.openDaysBefore);
  const seats = MOCK_REGISTER.seats[examId];
  return [
    `${formatDate(open)} ${MOCK_REGISTER.openTime}부터 · 마감일 ${MOCK_REGISTER.closeTime}까지`,
    seats ? `선착순 · 시간대별 ${seats}명` : "선착순",
  ].join("\n");
}

/** 추천 회차 기준 일정표. 화면과 저장용 이미지가 같은 값을 쓴다. */
export function timelineItems(
  plan: ExamPlan,
  termId: string,
  criterion: string | null,
): TimelineItem[] {
  const s = plan.recommended;
  if (!s) return [];
  const { certifyBy, applyBy } = deadlines(termId);
  const mock = plan.exam.group === "mock";
  // 수시 응시형이고 기한이 있으면 "늦어도 이날까지" 일정이다.
  const latest = plan.rolling && plan.last !== null;
  const items: TimelineItem[] = [];
  const site = {
    label: mock ? "신청 사이트 바로가기" : "접수 사이트 바로가기",
    url: plan.exam.siteUrl,
  };
  // 수시 응시형이고 기한이 없으면 "가장 빨리 볼 수 있는 날"만 안내한다.
  // 이때 접수 날짜는 마감이 아니라 오늘 기준으로 계산한 값이라, 마감처럼 보이지 않게 뺀다.
  const earliest = plan.rolling && !latest;
  // 수시 응시형인데 며칠 전까지 접수해야 하는지 모르면 접수 줄을 넣지 않는다.
  const hasRegister =
    !earliest && (!plan.rolling || plan.exam.rolling?.registerLeadDays != null);
  if (hasRegister) {
    items.push({
      label: latest ? "접수 기한" : mock ? "신청 마감" : "접수 마감",
      date: s.registrationDeadline,
      hint: latest
        ? "조기 마감될 수 있어 미리 접수 권장"
        : mock
          ? mockRegisterHint(plan.exam.id, s.registrationDeadline)
          : "",
      link: site,
    });
  }
  const round = roundLabel(s.round);
  items.push(
    {
      label: latest ? "응시 기한" : earliest ? "가장 빠른 응시일" : "시험일",
      date: s.testDate,
      hint: s.altTestDate
        ? `${round ? `${round} · ` : ""}${formatDate(s.testDate)} 또는 ${formatDate(s.altTestDate)} 중 선택`
        : latest
          ? "이날까지 응시하면 권장일까지 성적 발표"
          : earliest
            ? "수시 응시 · 원하는 날짜를 고를 수 있습니다"
            : (round ?? ""),
      // 접수 줄이 없는 시험은 여기에 접수 사이트를 단다.
      link: hasRegister ? undefined : site,
    },
    {
      label: mock ? "성적 공개" : "성적 발표",
      date: s.scoreReleaseDate,
      hint: criterion ? `내 기준 ${criterion}인지 확인` : "기준 충족 여부 확인",
    },
  );
  // 신청 방법 (국제어학원 "학사행정 신청방법" 공지): 성적표를 인쇄해 사진이나 스캔 파일로 올린다.
  // TOEFL 은 시행기관 검증이 안 되어 원본을 국제어학원에 따로 낸다.
  const applyHint = (first: string) =>
    [
      first,
      "학사행정 > 외국어능력졸업인증신청",
      plan.exam.id === "toefl"
        ? "성적표 인쇄 후 사진·스캔 파일 첨부\n원본은 국제어학원에 제출"
        : "성적표 인쇄 후 사진·스캔 파일 첨부",
    ].join("\n");
  if (certifyBy && applyBy) {
    if (!mock && latest) {
      // 수시 응시의 "늦어도" 일정은 성적이 권장일에 나오므로 권장일을 그대로 보여 준다.
      items.push({
        label: "인증 신청 권장일",
        date: applyBy,
        hint: applyHint("성적 확인 후 바로 신청 가능"),
        accent: true,
      });
    } else if (!mock) {
      // 신청은 성적이 나온 날부터 할 수 있다. 권장일(늦어도 이날)은 인증 기한 줄에 적는다.
      items.push({
        label: "인증 신청",
        date: s.scoreReleaseDate,
        dateSuffix: s.scoreReleaseDate < applyBy ? "부터" : undefined,
        hint: applyHint("성적 확인 후 바로 신청"),
        accent: true,
      });
    }
    items.push({
      label: "인증 기한",
      date: certifyBy,
      hint: mock
        ? MOCK_AUTO_HINT
        : latest
          ? "학사안내 기준, 이날까지 인증 완료"
          : `${formatDate(applyBy)}까지 신청 권장`,
      accent: mock,
    });
  } else if (mock) {
    // 교내 모의시험은 기준을 넘으면 따로 신청하지 않아도 인증된다.
    items.push({
      label: "자동 인증",
      date: s.scoreReleaseDate,
      dateSuffix: " 이후",
      hint: MOCK_AUTO_HINT,
      accent: true,
    });
  } else {
    // 기한이 없어도 신청은 성적이 나온 날부터 할 수 있다. 유효기간은 "늦어도 이날"이다.
    items.push(
      {
        label: "인증 신청",
        date: s.scoreReleaseDate,
        dateSuffix: "부터",
        hint: applyHint("성적 확인 후 바로 신청"),
        accent: true,
      },
      {
        label: "성적 유효기간",
        date: addYears(s.testDate, SCORE_VALID_YEARS),
        // 국제어학원 안내: 처리에 시간이 걸려 유효기간 만료 최소 1주일 전에 제출해야 한다.
        hint: `시험일로부터 ${SCORE_VALID_YEARS}년 · 만료 1주일 전까지 신청`,
      },
    );
  }
  return items;
}

/**
 * 일정표에서 날짜 옆에 붙일 알약. 지난 줄은 "지남", 앞으로 올 줄 가운데 가장 가까운 한 줄만
 * 디데이를 붙인다. 나머지 줄은 날짜만 보여 준다.
 */
export function timelinePill(
  items: TimelineItem[],
  today: string,
  index: number,
): { text: string; tone: DdayTone } | null {
  const it = items[index];
  if (it.date < today) return { text: "지남", tone: "past" };
  return index === items.findIndex((x) => x.date >= today) ? ddayInfo(today, it.date) : null;
}

/** 대체프로그램 일정표 위에 붙는 한 줄 */
export const ALT_NOTE = `대상: ${ALT_PROGRAM_COMMON.target}`;

/** 대체프로그램 일정표. 시험과 달리 접수 → 수업 → 이수 순서다. */
export function altTimelineItems(p: AltProgram): TimelineItem[] {
  return [
    {
      label: "접수 마감",
      date: p.applyTo,
      // 입금기한이 접수 마감과 같은 날이면 여기에 같이 적는다. 수업 시작 때 내는 것으로 읽히지 않게 한다.
      hint:
        p.payBy === p.applyTo
          ? `${ALT_PROGRAM_COMMON.howToApply}\n수강료 ${ALT_PROGRAM_COMMON.fee}도 이날까지 입금`
          : ALT_PROGRAM_COMMON.howToApply,
      link: { label: "학교 공지 바로가기", url: p.sourceUrl },
    },
    {
      label: "수업 시작",
      date: p.classFrom,
      hint: p.payBy
        ? p.payBy === p.applyTo
          ? ""
          : `수강료 ${ALT_PROGRAM_COMMON.fee} · ${formatDate(p.payBy)}까지 입금`
        : `수강료 ${ALT_PROGRAM_COMMON.fee}`,
    },
    {
      label: "수업 종료",
      date: p.classTo,
      hint: p.note ? `${ALT_PROGRAM_COMMON.pass}\n${p.note}` : `${ALT_PROGRAM_COMMON.pass} · 이수 후 인증 확인`,
      accent: true,
    },
  ];
}
