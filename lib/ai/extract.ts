// AI가 하는 일은 여기 하나뿐이다: 공지 글에서 시험 일정을 정해진 형식으로 뽑는다.
// 기준 판정과 날짜 계산은 lib/plan.ts 의 규칙이 맡는다.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

export const EXAM_KEYS = [
  "toeic",
  "toeic-speaking",
  "opic",
  "toefl",
  "gtelp",
  "teps",
  "ielts",
  "hsk",
  "mock-toeic",
  "mock-speaking",
  "mock-opic",
] as const;

const isoDate = z.string().describe("YYYY-MM-DD 형식의 날짜");

const SessionSchema = z.object({
  exam: z.enum(EXAM_KEYS).describe("어느 시험의 회차인지"),
  round: z.string().describe("공지에 적힌 회차 이름. 예: '1차', '제530회'"),
  campus: z
    .enum(["global", "medical"])
    .nullable()
    .describe("교내 시험이 캠퍼스별로 나뉘면 global(글로벌캠퍼스) 또는 medical(메디컬캠퍼스). 구분이 없으면 null"),
  registration_start: isoDate.nullable().describe("접수(신청) 시작일. 공지에 없으면 null"),
  registration_deadline: isoDate.describe("접수(신청) 마감일"),
  test_dates: z.array(isoDate).describe("시험일. 한 회차에 고를 수 있는 날이 여러 개면 모두"),
  score_release_date: isoDate.describe("성적 발표(공개)일"),
  evidence: z
    .string()
    .describe("이 회차의 날짜가 적힌 원문 줄을 한 글자도 바꾸지 않고 그대로 복사한 것"),
});

const ProgramSchema = z.object({
  title: z.string().describe("프로그램 이름. 예: '2026학년도 동계 대체프로그램'"),
  apply_from: isoDate,
  apply_to: isoDate,
  class_from: isoDate,
  class_to: isoDate,
  evidence: z.string().describe("기간이 적힌 원문 줄을 그대로 복사한 것"),
});

const RollingRuleSchema = z.object({
  exam: z.enum(EXAM_KEYS),
  register_lead_days: z
    .number()
    .int()
    .nullable()
    .describe("시험일 며칠 전까지 접수해야 하는지. 공지에 없으면 null"),
  result_days: z.number().int().describe("시험일 며칠 뒤에 성적이 나오는지"),
  evidence: z.string().describe("규칙이 적힌 원문 줄을 그대로 복사한 것"),
});

export const ExtractionSchema = z.object({
  is_schedule_notice: z.boolean().describe("이 글에 시험 또는 프로그램 일정이 실제로 들어 있는지"),
  summary: z.string().describe("이 공지가 무엇인지 한 문장"),
  sessions: z.array(SessionSchema),
  programs: z.array(ProgramSchema),
  rolling_rules: z.array(RollingRuleSchema),
  uncertain: z
    .array(z.string())
    .describe("공지만으로 확정할 수 없어서 넣지 않았거나 사람이 확인해야 하는 점"),
});

export type Extraction = z.infer<typeof ExtractionSchema>;

const SYSTEM = `너는 대학 외국어졸업인증 서비스의 데이터 입력을 돕는다. 시험 주관사 홈페이지나 대학 공지의 글을 받아, 그 안에 적힌 일정을 정해진 형식으로 옮기는 일만 한다.

이 결과는 학생들의 시험 접수 일정표에 쓰인다. 날짜가 하나라도 틀리면 학생이 접수나 졸업을 놓칠 수 있으므로, 글에 적힌 것만 옮기고 추측으로 채우지 않는다. 사람이 원문과 나란히 놓고 확인한 뒤에만 반영되니, 애매한 것은 숨기지 말고 uncertain 에 적는다.

옮기는 규칙:
- 날짜는 YYYY-MM-DD 로 쓴다. 글에 월·일만 있으면 제목이나 본문의 연도·학기를 보고 연도를 정한다. 12월에서 1월로 넘어가면 연도가 바뀐다. 연도를 정할 근거가 없으면 그 항목을 넣지 말고 uncertain 에 적는다.
- "12.07.(월) 09:00 ~ 12.10.(목) 18:00" 같은 기간은 앞이 시작일, 뒤가 마감일이다.
- 접수 기간이 정기접수와 추가접수(특별추가접수)로 나뉘어 있으면 registration_start 와 registration_deadline 에는 정기접수 기간을 넣는다. 추가접수는 응시료가 더 비싼 경우가 많아 학생에게는 정기접수 마감을 안내한다. 추가접수가 따로 있다는 사실은 uncertain 에 한 줄로 적는다.
- 한 회차에 시험일이 여러 날이면 test_dates 에 모두 넣는다.
- 접수 마감일, 시험일, 성적 발표일 가운데 하나라도 글에 없으면 그 회차는 sessions 에 넣지 말고 uncertain 에 무엇이 빠졌는지 적는다.
- evidence 에는 그 날짜들이 적힌 원문 줄을 그대로 복사한다. 요약하거나 고쳐 쓰지 않는다. 자동 검사가 이 문장이 원문에 있는지 대조한다.
- 수시로 응시하는 시험처럼 회차표 대신 "시험 후 며칠 뒤 성적 발표" 같은 규칙만 있으면 rolling_rules 에 넣는다. 성적 발표까지 걸리는 날이 "3~5일"처럼 범위로 적혀 있거나 글 안에서 서로 다르게 적혀 있으면, 가장 늦은 값을 result_days 에 넣는다 (학생이 늦게 나오는 경우에 맞춰 계획해야 기한을 놓치지 않는다). 그렇게 정했다는 사실과 원문의 다른 값은 uncertain 에 적는다. 며칠 전까지 접수해야 하는지 글에 없으면 register_lead_days 는 null 로 둔다.
- 외국어졸업인증 대체프로그램처럼 접수 기간과 수업 기간이 있는 과정은 programs 에 넣는다.
- "[행 구분: …]" 은 원문 표의 그 줄에 붙어 있던 표시(HTML class)다. 화면 글자가 아니지만, 그 줄이 어떤 시험의 일정인지 알려 주는 경우가 있다 (예: speaking, writing, speakingwriting). 같은 표에 여러 시험이 섞여 있으면 이 표시로 구분하고, 요청된 시험 구분에 해당하지 않는 줄(예: Writing 만 보는 줄)은 sessions 에 넣지 않는다. 표시의 뜻이 분명하지 않으면 uncertain 에 적는다.
- 접수 마감일이 오늘 날짜보다 앞인 회차는 이미 접수할 수 없으므로 sessions 에 넣지 않는다. 뺀 회차가 있으면 몇 개를 뺐는지 uncertain 에 한 줄로 적는다. 접수 마감일이 오늘이거나 그 뒤인 회차는 하나도 빠뜨리지 않는다.
- 글에 일정이 없으면 is_schedule_notice 를 false 로 하고 목록은 비운다.

시험 구분:
- toeic: TOEIC 정기시험 / toeic-speaking: TOEIC Speaking / opic: OPIc / toefl: TOEFL iBT / gtelp: G-TELP / teps: TEPS / ielts: IELTS / hsk: HSK
- mock-toeic: 대학 교내 모의토익 / mock-speaking: 교내 모의토익스피킹 / mock-opic: 교내 모의오픽
- 교내 모의시험 공지는 캠퍼스나 학기별로 표가 나뉘어 있을 수 있다. 회차 이름에 그 구분을 함께 적는다. 예: "글로벌캠퍼스 겨울방학 1차"`;

export class ExtractionRefused extends Error {}

/** today: 오늘 날짜(YYYY-MM-DD). 이미 접수가 끝난 회차를 빼는 기준이다. */
export async function extractSchedule(
  noticeText: string,
  sourceLabel: string,
  today: string,
): Promise<Extraction> {
  const client = new Anthropic();
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    // 정책상 거절되면 서버가 대체 모델로 같은 요청을 다시 실행한다.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `출처: ${sourceLabel}\n오늘 날짜: ${today}\n\n아래가 공지 본문 전체다.\n\n<notice>\n${noticeText}\n</notice>`,
      },
    ],
    output_config: { effort: "medium", format: zodOutputFormat(ExtractionSchema) },
  });
  if (response.stop_reason === "refusal") {
    throw new ExtractionRefused("AI가 이 글의 처리를 거절했어요.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new Error("AI 응답이 완성되지 않았어요. 본문을 나눠서 다시 시도해 주세요.");
  }
  return response.parsed_output;
}
