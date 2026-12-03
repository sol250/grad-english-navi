// 규칙 기반 계산. AI를 쓰지 않는다. (설계서 F1~F3)
import {
  CRITERIA,
  GRAD_TERMS,
  PROCESSING_DAYS,
  SCORE_VALID_YEARS,
  type CriteriaRow,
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

export function dday(today: string, target: string): string {
  const n = diffDays(today, target);
  if (n === 0) return "D-DAY";
  return n > 0 ? `D-${n}` : `D+${-n}`;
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

/** 시험별 내 기준을 사람이 읽는 글자로 */
export function criterionFor(row: CriteriaRow, exam: Exam): string {
  switch (exam.criterion) {
    case "toeic":
      return `${row.toeic}점 이상`;
    case "toeicSpeaking":
      return `${row.toeicSpeaking} 이상`;
    case "opic":
      return `${row.opic} 이상`;
    case "toefl":
      return `${row.toefl}점 이상`;
    case "gtelp":
      return `${row.gtelp} 이상`;
    case "teps":
      return `${row.teps}점 이상`;
    case "ielts":
      return `${row.ielts} 이상`;
    case "hsk":
      return "3급 이상";
  }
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
  const term = GRAD_TERMS.find((t) => t.id === termId) ?? GRAD_TERMS[0];
  if (!term.certifyBy) return { certifyBy: null, applyBy: null };
  return { certifyBy: term.certifyBy, applyBy: addDays(term.certifyBy, -PROCESSING_DAYS) };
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
  const last = toSession(latestTest, "늦어도 이날까지 응시");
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
 */
export function applyChoice(plan: ExamPlan, round: string | undefined): ExamPlan {
  if (!round || plan.rolling) return plan;
  const picked = plan.feasible.find((s) => s.round === round);
  return picked ? { ...plan, recommended: picked } : plan;
}

/** 시험 카드에 붙는 한 줄 상태 */
export function planBadge(plan: ExamPlan, hasDeadline: boolean): string {
  if (plan.noSchedule) return "일정 준비 중";
  if (plan.feasible.length === 0) {
    if (plan.notAnnounced) return "일정 공지 전";
    return hasDeadline ? "기한 전 성적 불가" : "신청 가능한 회차 없음";
  }
  if (plan.rolling) return "수시 응시 가능";
  return hasDeadline ? `응시 기회 ${plan.feasible.length}회` : "지금 신청 가능";
}

/** 일정표 위에 붙는 한 줄 설명 */
export function planNote(plan: ExamPlan, hasDeadline: boolean): string {
  // 고른 회차가 가능한 회차 중 몇 번째인지 (고르지 않았으면 0)
  const at = plan.recommended ? Math.max(0, plan.feasible.indexOf(plan.recommended)) : 0;
  if (!hasDeadline) {
    if (plan.rolling) return "수시 응시 · 원하는 날짜에 응시할 수 있습니다";
    return at === 0 ? "지금 신청할 수 있는 가장 가까운 회차입니다" : "직접 고른 회차입니다";
  }
  if (plan.rolling) {
    return plan.last
      ? `수시 응시 · 늦어도 ${formatDate(plan.last.testDate)}까지 응시해야 권장일 전에 성적이 나옵니다`
      : "수시 응시";
  }
  const retakes = plan.feasible.length - 1 - at;
  if (retakes > 0) {
    return `이 회차에 응시하면 재응시 기회가 ${retakes}회 남습니다 · 마지막 기회 ${
      plan.last ? formatDate(plan.last.testDate) : ""
    }`;
  }
  return "재응시 기회가 없는 마지막 회차입니다";
}

export type TimelineItem = {
  label: string;
  date: string;
  hint: string;
  accent?: boolean;
};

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
  // 수시 응시형인데 며칠 전까지 접수해야 하는지 모르면 접수 줄을 넣지 않는다.
  if (!plan.rolling || plan.exam.rolling?.registerLeadDays != null) {
    items.push({
      label: latest ? "늦어도 접수" : mock ? "신청 마감" : "접수 마감",
      date: s.registrationDeadline,
      hint: latest
        ? "정기 접수 기준 · 자리가 일찍 찰 수 있으니 미리 접수"
        : mock
          ? "교내 모의시험 사이트에서 신청"
          : "시험 접수 사이트에서 신청",
    });
  }
  items.push(
    {
      label: latest ? "늦어도 응시" : "시험일",
      date: s.testDate,
      hint: s.altTestDate
        ? `${s.round} · ${formatDate(s.testDate)} 또는 ${formatDate(s.altTestDate)} 중 선택`
        : latest
          ? "이날까지 응시하면 권장일 전에 성적이 나옵니다 · 일찍 볼수록 재응시 여유"
          : plan.rolling
            ? "가장 빠른 응시 기준"
            : s.round,
    },
    {
      label: mock ? "성적 공개" : "성적 발표",
      date: s.scoreReleaseDate,
      hint: criterion ? `내 기준 ${criterion}인지 확인` : "기준 충족 여부 확인",
    },
  );
  if (certifyBy && applyBy) {
    if (!mock) {
      items.push({
        label: "인증 신청 권장일",
        date: applyBy,
        hint: "학사행정 > 외국어능력졸업인증신청",
        accent: true,
      });
    }
    items.push({
      label: "인증 기한",
      date: certifyBy,
      hint: mock
        ? "기준을 넘으면 3~5일 안에 자동 인증 (따로 신청 안 해도 됨)"
        : "학사안내 기준, 이날까지 인증 완료",
      accent: mock,
    });
  } else {
    items.push({
      label: "성적 유효기간",
      date: addYears(s.testDate, SCORE_VALID_YEARS),
      hint: `시험일로부터 ${SCORE_VALID_YEARS}년 · 이 전에 인증 신청을 마쳐야 합니다`,
      accent: true,
    });
  }
  return items;
}
