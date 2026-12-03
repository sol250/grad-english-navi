// 학과·학번별 기준 점수는 공식 HWP에서 뽑은 lib/criteria.generated.ts 를 쓴다.
// 교내 모의시험 일정과 대체프로그램은 국제어학원 공지의 실제 값이다.
// 공인시험 8종의 회차 일정은 여기 적지 않는다. AI가 공식 공지에서 읽고
// 운영자가 승인한 값이 DB에 들어오면 buildExams 가 채운다. 없으면 "일정 준비 중"이다.

import type { ScheduleData } from "./db";

export { CRITERIA, type CriteriaRow } from "./criteria.generated";

/** 기준표 출처 (학사안내 > 졸업 > 학번별 졸업인증 기준점수) */
export const CRITERIA_SOURCE = {
  label: "가천대학교 학번별 외국어능력 졸업인증 기준점수",
  url: "https://www.gachon.ac.kr/kor/3219/subview.do",
};

export const ADMISSION_YEARS = [26, 25, 24, 23, 22, 21, 20, 19, 18, 17];

export type GradTerm = {
  id: string;
  label: string;
  /**
   * 학사안내 기준 인증 기한: 2월 졸업은 직전년도 12월 말, 8월 졸업은 6월 말.
   * 졸업이 아직 먼 경우(2028년 이후)는 null 이고 역산 일정을 만들지 않는다.
   */
  certifyBy: string | null;
};

export const GRAD_TERMS: GradTerm[] = [
  { id: "2027-02", label: "2027년 2월 졸업", certifyBy: "2026-12-31" },
  { id: "2027-08", label: "2027년 8월 졸업", certifyBy: "2027-06-30" },
  { id: "later", label: "2028년 이후", certifyBy: null },
];

/**
 * 인증 처리 여유(일). 공지에 "신청 후 3~5일 뒤 확인" / "일주일 후 확인"으로 나와 있어
 * 기한 7일 전까지 신청(또는 성적 공개)되도록 안내한다.
 */
export const PROCESSING_DAYS = 7;

/** 성적 유효기간(년). 응시일로부터 2년 이내 성적만 인정된다. */
export const SCORE_VALID_YEARS = 2;

/** 성적 인정 조건 (국제어학원 "학사행정 신청방법" 공지) */
export const SCORE_RULES = [
  "재학 중에 본 시험만 인정돼요.",
  "응시일로부터 2년이 지나지 않은 성적이어야 해요.",
  "정기시험 성적표만 가능해요. (특별시험·기관 토플 등 불가)",
  "전공이 정해지기 전인 학부·계열 소속은 신청할 수 없어요.",
  "편입·외국인 전형 등 면제 대상이 따로 있어요.",
];

export type ExamId =
  | "toeic"
  | "toeic-speaking"
  | "opic"
  | "toefl"
  | "gtelp"
  | "teps"
  | "ielts"
  | "hsk"
  | "mock-toeic"
  | "mock-speaking"
  | "mock-opic";

/** 인증 방법 묶음 */
export type ExamGroupId = "official" | "mock";

export const EXAM_GROUPS: { id: ExamGroupId; title: string; summary: string }[] = [
  { id: "official", title: "공인시험", summary: "정기시험 성적표로 직접 인증 신청" },
  { id: "mock", title: "교내 모의시험", summary: "5,000원부터 · 기준을 넘으면 자동 인증" },
];

/** 어떤 기준 점수를 적용하는지 */
export type CriterionKind =
  | "toeic"
  | "toeicSpeaking"
  | "opic"
  | "toefl"
  | "gtelp"
  | "teps"
  | "ielts"
  | "hsk";

type ExamBase = {
  id: ExamId;
  group: ExamGroupId;
  name: string;
  criterion: CriterionKind;
  /** 응시료 안내 (확인된 경우만) */
  fee?: string;
  siteName: string;
  siteUrl: string;
  /** 일정 출처 */
  scheduleSource?: string;
};

export type Exam = ExamBase & {
  /** 정해진 회차 (접수 마감 빠른 순). 수시 응시형이거나 일정이 없으면 빈 배열 */
  sessions: Session[];
  /** 수시 응시형이면 "시험일 + N일 = 성적 발표" 규칙. 아니면 null */
  rolling: { registerLeadDays: number | null; resultDays: number } | null;
};

export type Session = {
  round: string;
  registrationDeadline: string;
  testDate: string;
  /** 같은 회차에서 고를 수 있는 다른 시험일 */
  altTestDate?: string;
  scoreReleaseDate: string;
};

export type Campus = "global" | "medical";

const MOCK_SOURCE = "국제어학원 공지 (2026.08.03) 겨울방학 일정";
const MOCK_SITE = { siteName: "교내 모의시험 신청", siteUrl: "https://gcu.english.co.kr" };

/**
 * 2026학년도 겨울방학 교내 모의시험 (글로벌캠퍼스). 회차마다
 * [신청 마감, 화요일 시험, 목요일 시험, 성적 공개] 이다.
 */
const WINTER_MOCK: [string, string, string, string][] = [
  ["2026-12-10", "2026-12-15", "2026-12-17", "2026-12-23"],
  ["2026-12-17", "2026-12-22", "2026-12-24", "2026-12-30"],
  ["2026-12-24", "2026-12-29", "2026-12-31", "2027-01-06"],
  ["2026-12-31", "2027-01-05", "2027-01-07", "2027-01-13"],
  ["2027-01-07", "2027-01-12", "2027-01-14", "2027-01-20"],
  ["2027-01-14", "2027-01-19", "2027-01-21", "2027-01-27"],
];

/** which: 화·목 둘 다 / 화요일만 / 목요일만 */
function mockSessions(which: "both" | "tue" | "thu"): Session[] {
  return WINTER_MOCK.map(([reg, tue, thu, score], i) => ({
    round: `겨울방학 ${i + 1}차`,
    registrationDeadline: reg,
    testDate: which === "thu" ? thu : tue,
    altTestDate: which === "both" ? thu : undefined,
    scoreReleaseDate: score,
  }));
}

const official = (
  id: ExamId,
  name: string,
  criterion: CriterionKind,
  siteName: string,
  siteUrl: string,
): Exam => ({ id, group: "official", name, criterion, siteName, siteUrl, sessions: [], rolling: null });

/** DB에 승인된 일정이 없을 때의 기본값. 공인시험은 일정이 비어 있다. */
const BASE_EXAMS: Exam[] = [
  official("toeic", "TOEIC", "toeic", "TOEIC 공식 사이트", "https://exam.toeic.co.kr"),
  official(
    "toeic-speaking",
    "TOEIC Speaking",
    "toeicSpeaking",
    "TOEIC Speaking 공식 사이트",
    "https://www.toeicswt.co.kr",
  ),
  official("opic", "OPIc", "opic", "OPIc 공식 사이트", "https://www.opic.or.kr"),
  official("toefl", "TOEFL iBT", "toefl", "TOEFL 공식 사이트", "https://www.ets.org/ko/toefl"),
  official("gtelp", "G-TELP", "gtelp", "G-TELP 공식 사이트", "https://www.g-telp.co.kr:335/"),
  official("teps", "TEPS", "teps", "TEPS 공식 사이트", "https://www.teps.or.kr"),
  official("ielts", "IELTS", "ielts", "IELTS 공식 사이트", "https://www.ielts.org"),
  official("hsk", "HSK", "hsk", "HSK 한국사무국", "https://www.hsk.or.kr"),
  {
    id: "mock-toeic",
    group: "mock",
    name: "모의토익",
    criterion: "toeic",
    fee: "5,000원",
    ...MOCK_SITE,
    scheduleSource: MOCK_SOURCE,
    sessions: mockSessions("both"),
    rolling: null,
  },
  {
    id: "mock-speaking",
    group: "mock",
    name: "모의토익스피킹",
    criterion: "toeicSpeaking",
    fee: "15,000원",
    ...MOCK_SITE,
    scheduleSource: MOCK_SOURCE,
    sessions: mockSessions("tue"),
    rolling: null,
  },
  {
    id: "mock-opic",
    group: "mock",
    name: "모의오픽",
    criterion: "opic",
    fee: "15,000원",
    ...MOCK_SITE,
    scheduleSource: MOCK_SOURCE,
    sessions: mockSessions("thu"),
    rolling: null,
  },
];

const DB_SOURCE = "AI가 공지에서 읽고 운영자가 확인한 일정";

/**
 * 기본값 위에 DB의 승인된 일정을 덮어쓴다. DB에 그 시험의 일정이 있으면 DB 값을,
 * 없으면 기본값을 쓴다. 캠퍼스가 적힌 회차는 내 캠퍼스 것만 남긴다.
 */
export function buildExams(schedule: ScheduleData | null, campus: Campus): Exam[] {
  if (!schedule) return BASE_EXAMS;
  return BASE_EXAMS.map((base) => {
    const rule = schedule.rules.find((r) => r.exam === base.id);
    const rows = schedule.sessions.filter((r) => r.exam === base.id);
    if (!rule && rows.length === 0) return base;
    const sessions: Session[] = rows
      .filter((r) => r.campus === null || r.campus === campus)
      .filter((r) => r.test_dates.length > 0)
      .map((r) => ({
        round: r.round.replace(/^(글로벌|메디컬)캠퍼스\s*/, ""),
        registrationDeadline: r.registration_deadline,
        testDate: r.test_dates[0],
        altTestDate: r.test_dates[1],
        scoreReleaseDate: r.score_release_date,
      }))
      .sort((a, b) => a.registrationDeadline.localeCompare(b.registrationDeadline));
    return {
      ...base,
      scheduleSource: DB_SOURCE,
      sessions,
      rolling: rule
        ? { registerLeadDays: rule.register_lead_days, resultDays: rule.result_days }
        : null,
    };
  });
}

/** 졸업인증 대체프로그램 (국제어학원 공지) */
export type AltProgram = {
  title: string;
  /** 접수 기간 */
  applyFrom: string;
  applyTo: string;
  /** 수업 기간 */
  classFrom: string;
  classTo: string;
  note: string;
  sourceLabel: string;
  sourceUrl: string;
};

export const ALT_PROGRAM_COMMON = {
  fee: "300,000원",
  target: "기준 점수에 못 미친 3학년 이상 재학생 (휴학생·초과학기자 가능)",
  pass: "40시간 중 34시간 이상 출석 + 최종 성적 70점 이상",
  howToApply: "학사행정 > 학적관리 > 학생화면 > 외국어능력 졸업인증대체프로그램신청",
  frequency: "매년 4번 (1학기, 여름방학, 2학기, 겨울방학)",
  pageUrl: "https://www.gachon.ac.kr/languagecenter/2461/subview.do",
};

/** 졸업 학기별로 공지된 대체프로그램. 없으면 아직 공지 전이다. */
export const ALT_PROGRAMS: Record<string, AltProgram | undefined> = {
  "2027-02": {
    title: "2026학년도 동계 대체프로그램",
    applyFrom: "2026-11-09",
    applyTo: "2026-12-18",
    classFrom: "2026-12-28",
    classTo: "2027-01-15",
    note: "공지에 따르면 이수를 마치면 2027년 2월 졸업이 가능해요. 승인은 이수 후 7일 이내에 처리돼요.",
    sourceLabel: "국제어학원 공지 (2026.11.04)",
    sourceUrl: "https://www.gachon.ac.kr/bbs/languagecenter/342/126739/artclView.do",
  },
};
