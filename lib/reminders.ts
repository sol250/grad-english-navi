// 알림 메일. 무엇을 언제 보낼지 정하고 보낸다. 서버에서만 쓴다.
import { ALT_ID, ALT_PROGRAM_COMMON, altProgramFor, buildExams } from "@/lib/data";
import type { ScheduleData } from "@/lib/db";
import { sendMail } from "@/lib/mail";
import {
  applyChoice,
  deadlines,
  diffDays,
  formatDate,
  mockRegisterHint,
  planExam,
  roundLabel,
} from "@/lib/plan";
import {
  activeSubscribers,
  claimNotification,
  releaseNotification,
  type Subscriber,
} from "@/lib/subscribers";

/** 마감 며칠 전에 알릴지 (캘린더 알림과 같다: 3일 전과 당일) */
const REMIND_DAYS = [3, 0];

export type Reminder = {
  kind: "register" | "apply";
  /** 같은 알림을 두 번 보내지 않기 위한 열쇠 */
  targetKey: string;
  /** 메일 제목에 들어갈 짧은 말 */
  title: string;
  /** 메일 본문 한 줄 */
  line: string;
};

function dLabel(days: number): string {
  return days === 0 ? "오늘입니다" : `${days}일 남았습니다`;
}

/** 오늘 이 학생에게 보내야 할 알림. 이미 체크한 단계는 알리지 않는다. */
export function dueReminders(sub: Subscriber, schedule: ScheduleData, today: string): Reminder[] {
  const out: Reminder[] = [];
  const exams = buildExams(schedule, "global").filter((e) => sub.exams.includes(e.id));
  const { applyBy } = deadlines(sub.term_id);
  let needsApply = false;

  for (const exam of exams) {
    const done = sub.progress?.[exam.id] ?? {};
    const mock = exam.group === "mock";
    if (!mock && !done.applied) needsApply = true;
    // 일정에 넣은 회차의 성적 발표일에 한 번 알린다. 신청은 성적이 나온 날부터 할 수 있다.
    // 이미 성적을 확인했거나 신청까지 끝냈다고 체크했으면 알리지 않는다.
    const mine = done.round ? exam.sessions.find((s) => s.round === done.round) : null;
    // 신청할 때 성적표를 사진이나 스캔 파일로 올려야 한다. TOEFL 은 원본도 따로 낸다.
    const paper =
      exam.id === "toefl"
        ? "성적표 인쇄 후 사진·스캔 파일 첨부, 원본은 국제어학원에 제출"
        : "성적표 인쇄 후 사진·스캔 파일 첨부";
    if (mine && mine.scoreReleaseDate === today && !done.scored && !done.applied) {
      out.push({
        kind: "apply",
        targetKey: `score:${exam.id}:${mine.scoreReleaseDate}`,
        title: mock ? `${exam.name} 성적 공개일` : `${exam.name} 성적 발표일`,
        line: mock
          ? `${exam.name} 성적 공개일입니다. 응시했다면 성적을 확인하세요. 기준을 넘었으면 일주일 안에 자동으로 인증됩니다. (별도 신청 불필요)`
          : applyBy
            ? `${exam.name} 성적 발표일입니다. 응시했다면 성적을 확인하고, 기준을 넘었으면 바로 인증 신청하세요. 인증 신청 권장일은 ${formatDate(applyBy)}입니다. (학사행정 > 외국어능력졸업인증신청, ${paper})`
            : `${exam.name} 성적 발표일입니다. 응시했다면 성적을 확인하고, 기준을 넘었으면 바로 인증 신청하세요. 성적은 유효기간(2년) 만료 1주일 전까지 신청해야 합니다. (학사행정 > 외국어능력졸업인증신청, ${paper})`,
      });
    }
    if (done.registered) continue;
    // 학생이 직접 고른 회차가 있으면 그 회차의 마감을 알린다.
    const plan = applyChoice(planExam(exam, sub.term_id, today), done.round);
    // 수시 응시형은 "늦어도 이날까지"가 있을 때만 알린다. 기한이 없으면 가장 빠른 응시일이
    // 날마다 바뀌어서, 그대로 두면 매일 알림이 나간다.
    if (plan.rolling && !plan.last) continue;
    const s = plan.recommended;
    if (!s) continue;
    const left = diffDays(today, s.registrationDeadline);
    if (!REMIND_DAYS.includes(left)) continue;
    const word = mock ? "신청" : "접수";
    const dTag = left === 0 ? "D-DAY" : `D-${left}`;
    const round = roundLabel(s.round);
    out.push({
      kind: "register",
      targetKey: `${exam.id}:${s.registrationDeadline}:${left}`,
      title: plan.rolling ? `${exam.name} 접수 기한 ${dTag}` : `${exam.name} ${word} 마감 ${dTag}`,
      line: plan.rolling
        ? `${exam.name}은 수시 응시입니다. 접수 기한이 ${dLabel(left)}: ${formatDate(s.registrationDeadline)} (응시 기한 ${formatDate(s.testDate)})`
        : `${exam.name} ${word} 마감이 ${dLabel(left)}: ${formatDate(s.registrationDeadline)} (${round ? `${round}, ` : ""}시험일 ${formatDate(s.testDate)})${
            mock && mockRegisterHint(exam.id, s.registrationDeadline)
              ? ` ${mockRegisterHint(exam.id, s.registrationDeadline).split("\n").join(", ")}. 정원이 차면 신청할 수 없습니다.`
              : ""
          }`,
    });
  }

  // 대체프로그램: 접수 마감 3일 전과 당일, 그리고 수업 시작 전날
  if (sub.exams.includes(ALT_ID)) {
    const done = sub.progress?.[ALT_ID] ?? {};
    const program = altProgramFor(schedule, sub.term_id, today, done.round);
    if (program) {
      const left = diffDays(today, program.applyTo);
      if (!done.registered && REMIND_DAYS.includes(left)) {
        out.push({
          kind: "register",
          targetKey: `${ALT_ID}:${program.applyTo}:${left}`,
          title: `대체프로그램 접수 마감 ${left === 0 ? "D-DAY" : `D-${left}`}`,
          line: `대체프로그램 접수 마감이 ${dLabel(left)}: ${formatDate(program.applyTo)} (${ALT_PROGRAM_COMMON.howToApply})${
            program.payBy
              ? ` 수강료 ${ALT_PROGRAM_COMMON.fee}은 ${formatDate(program.payBy)}까지 입금해야 합니다.`
              : ""
          }`,
        });
      }
      if (!done.taken && diffDays(today, program.classFrom) === 1) {
        out.push({
          kind: "register",
          targetKey: `${ALT_ID}:class:${program.classFrom}`,
          title: "대체프로그램 수업 시작 D-1",
          line: `대체프로그램 수업이 내일 시작합니다: ${formatDate(program.classFrom)} ~ ${formatDate(program.classTo)} (${ALT_PROGRAM_COMMON.pass})`,
        });
      }
    }
  }

  if (needsApply && applyBy) {
    const left = diffDays(today, applyBy);
    if (REMIND_DAYS.includes(left)) {
      out.push({
        kind: "apply",
        targetKey: `apply:${applyBy}:${left}`,
        title: `인증 신청 권장일 ${left === 0 ? "D-DAY" : `D-${left}`}`,
        line: `인증 신청 권장일이 ${dLabel(left)}: ${formatDate(applyBy)} (학사행정 > 외국어능력졸업인증신청)`,
      });
    }
  }
  return out;
}

export type SendSummary = { subscribers: number; mailed: number; failed: number };

/** 등록된 모든 학생에게 오늘 알림을 보낸다. 한 학생에게는 하루에 메일 한 통으로 묶는다. */
export async function sendDailyReminders(
  schedule: ScheduleData,
  today: string,
  baseUrl: string,
): Promise<SendSummary> {
  const subs = await activeSubscribers();
  const summary: SendSummary = { subscribers: subs.length, mailed: 0, failed: 0 };
  for (const sub of subs) {
    const fresh: Reminder[] = [];
    for (const r of dueReminders(sub, schedule, today)) {
      if (await claimNotification(sub.id, r.kind, r.targetKey)) fresh.push(r);
    }
    if (fresh.length === 0) continue;
    const result = await sendMail({
      to: sub.email,
      subject: `[졸업영어 내비] ${fresh[0].title}${fresh.length > 1 ? ` 외 ${fresh.length - 1}건` : ""}`,
      lines: [
        "외국어졸업인증 일정 알림입니다.",
        "",
        ...fresh.map((r) => `· ${r.line}`),
        "",
        "완료한 단계를 내 일정에서 체크하면 더 이상 알리지 않습니다.",
      ],
      button: { label: "내 일정 열기", url: `${baseUrl}/me/${sub.token}` },
    });
    if (result.ok) summary.mailed += 1;
    else {
      summary.failed += 1;
      // 보내지 못했으면 기록을 지워 다음 실행 때 다시 시도한다.
      for (const r of fresh) await releaseNotification(sub.id, r.kind, r.targetKey);
    }
  }
  return summary;
}

export type ScheduleChange = {
  exam: string;
  round: string;
  /** 바뀐 내용 한 줄 */
  line: string;
  /** 바뀐 뒤 값으로 만든 열쇠 */
  key: string;
};

/** 승인으로 이미 안내하던 회차의 날짜가 바뀌면, 그 시험을 고른 학생에게만 알린다. */
export async function notifyScheduleChanges(
  changes: ScheduleChange[],
  baseUrl: string,
): Promise<SendSummary> {
  const summary: SendSummary = { subscribers: 0, mailed: 0, failed: 0 };
  if (changes.length === 0) return summary;
  const names = new Map(buildExams(null, "global").map((e) => [e.id as string, e.name]));
  const subs = await activeSubscribers();
  for (const sub of subs) {
    const mine: ScheduleChange[] = [];
    for (const c of changes.filter((x) => sub.exams.includes(x.exam))) {
      if (await claimNotification(sub.id, "change", c.key)) mine.push(c);
    }
    if (mine.length === 0) continue;
    summary.subscribers += 1;
    const result = await sendMail({
      to: sub.email,
      subject: `[졸업영어 내비] ${names.get(mine[0].exam) ?? mine[0].exam} 일정이 바뀌었습니다`,
      lines: [
        "선택한 시험의 일정이 바뀌어 알려드립니다.",
        "",
        ...mine.map((c) => `· ${names.get(c.exam) ?? c.exam} ${c.round}: ${c.line}`),
        "",
        "내 일정에서 바뀐 날짜를 확인하세요.",
      ],
      button: { label: "내 일정 열기", url: `${baseUrl}/me/${sub.token}` },
    });
    if (result.ok) summary.mailed += 1;
    else {
      summary.failed += 1;
      for (const c of mine) await releaseNotification(sub.id, "change", c.key);
    }
  }
  return summary;
}

/** 메일 속 링크에 쓸 서비스 주소 */
export function baseUrlOf(request: Request): string {
  return (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
}
