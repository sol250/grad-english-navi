// 진행 체크. 브라우저와 서버가 같이 쓴다.

export const PROGRESS_STEPS = ["registered", "taken", "scored", "applied"] as const;
export type ProgressStep = (typeof PROGRESS_STEPS)[number];

/** 시험 id → 끝낸 단계와, 학생이 직접 고른 회차 이름 (고르지 않았으면 없음) */
export type Progress = Record<string, Partial<Record<ProgressStep, boolean>> & { round?: string }>;

/** 시험 id → 고른 회차 이름 */
export type Choices = Record<string, string>;

/** 화면에 보이는 단계 이름. 교내 모의시험은 기준을 넘으면 자동 인증된다. */
export function stepLabel(step: ProgressStep, mock: boolean): string {
  switch (step) {
    case "registered":
      return mock ? "신청" : "접수";
    case "taken":
      return "응시";
    case "scored":
      return "성적 확인";
    case "applied":
      return mock ? "인증 확인" : "인증 신청";
  }
}

/** 내 일정 페이지가 받는 내 정보 */
export type MyInfo = {
  /** 가운데를 가린 이메일 */
  email: string;
  admissionYear: number;
  dept: string | null;
  termId: string;
  exams: string[];
  progress: Progress;
  unsubscribed: boolean;
};
