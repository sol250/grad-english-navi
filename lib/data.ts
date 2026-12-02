// 학과·학번별 기준 점수는 공식 HWP에서 뽑은 lib/criteria.generated.ts 를 쓴다.
// 교내 모의시험 일정과 대체프로그램은 국제어학원 공지의 실제 값이다.
// ⚠️ 공인시험(TOEIC·TOEIC Speaking·OPIc) 회차 일정은 아직 "예시"다.
//    실제 일정은 AI가 시험 공식 홈페이지 공지에서 뽑아 채운다.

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
export type CriterionKind = "toeic" | "toeicSpeaking" | "opic";

type ExamBase = {
  id: ExamId;
  group: ExamGroupId;
  name: string;
  criterion: CriterionKind;
  /** 응시료 안내 (확인된 경우만) */
  fee?: string;
  siteName: string;
  siteUrl: string;
  /** true 면 회차 날짜가 예시 값이다 */
  example: boolean;
  /** 일정 출처 */
  scheduleSource?: string;
};

/** 정기 회차형: 회차마다 접수 마감·시험일·성적 발표일이 정해져 있다. */
export type FixedExam = ExamBase & {
  kind: "fixed";
  sessions: Session[];
};

/** 수시 응시형: 회차 대신 "시험일 + N일 = 성적 발표" 규칙으로 계산한다. */
export type RollingExam = ExamBase & {
  kind: "rolling";
  /** 시험일 며칠 전까지 접수해야 하는지 */
  registerLeadDays: number;
  /** 시험일 며칠 뒤 성적이 나오는지 */
  resultDays: number;
};

export type Exam = FixedExam | RollingExam;

export type Session = {
  round: string;
  registrationDeadline: string;
  testDate: string;
  /** 같은 회차에서 고를 수 있는 다른 시험일 */
  altTestDate?: string;
  scoreReleaseDate: string;
};

function addDaysISO(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 예시 회차 생성기. 실제 일정은 AI가 공식 공지에서 뽑아 채운다. */
function exampleSessions(
  first: string,
  last: string,
  stepDays: number,
  registerLead: number,
  scoreLag: number,
): Session[] {
  const out: Session[] = [];
  let n = 1;
  for (let t = first; t <= last; t = addDaysISO(t, stepDays)) {
    out.push({
      round: `예시 ${n}회차`,
      registrationDeadline: addDaysISO(t, -registerLead),
      testDate: t,
      scoreReleaseDate: addDaysISO(t, scoreLag),
    });
    n += 1;
  }
  return out;
}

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

export const EXAMS: Exam[] = [
  {
    id: "toeic",
    group: "official",
    kind: "fixed",
    name: "TOEIC",
    criterion: "toeic",
    siteName: "TOEIC 공식 사이트",
    siteUrl: "https://exam.toeic.co.kr",
    example: true,
    sessions: exampleSessions("2026-11-29", "2027-06-27", 14, 13, 11),
  },
  {
    id: "toeic-speaking",
    group: "official",
    kind: "fixed",
    name: "TOEIC Speaking",
    criterion: "toeicSpeaking",
    siteName: "TOEIC Speaking 공식 사이트",
    siteUrl: "https://www.toeicswt.co.kr",
    example: true,
    sessions: exampleSessions("2026-12-05", "2027-06-26", 7, 5, 5),
  },
  {
    id: "opic",
    group: "official",
    kind: "rolling",
    name: "OPIc",
    criterion: "opic",
    siteName: "OPIc 공식 사이트",
    siteUrl: "https://www.opic.or.kr",
    example: true,
    registerLeadDays: 3,
    resultDays: 5,
  },
  {
    id: "mock-toeic",
    group: "mock",
    kind: "fixed",
    name: "모의토익",
    criterion: "toeic",
    fee: "5,000원",
    ...MOCK_SITE,
    example: false,
    scheduleSource: MOCK_SOURCE,
    sessions: mockSessions("both"),
  },
  {
    id: "mock-speaking",
    group: "mock",
    kind: "fixed",
    name: "모의토익스피킹",
    criterion: "toeicSpeaking",
    fee: "15,000원",
    ...MOCK_SITE,
    example: false,
    scheduleSource: MOCK_SOURCE,
    sessions: mockSessions("tue"),
  },
  {
    id: "mock-opic",
    group: "mock",
    kind: "fixed",
    name: "모의오픽",
    criterion: "opic",
    fee: "15,000원",
    ...MOCK_SITE,
    example: false,
    scheduleSource: MOCK_SOURCE,
    sessions: mockSessions("thu"),
  },
];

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
