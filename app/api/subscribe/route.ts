import { ADMISSION_YEARS, ALT_ID, LATER_TERM, buildExams, validTermId } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { mailConfigured, sendMail } from "@/lib/mail";
import { baseUrlOf } from "@/lib/reminders";
import { cleanChoices, registerSubscriber } from "@/lib/subscribers";

type Body = {
  email?: string;
  year?: number;
  dept?: string | null;
  termId?: string;
  exams?: string[];
  /** 시험 id → 직접 고른 회차 이름 */
  choices?: unknown;
};

function fail(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

/** 알림 등록. 개인 링크를 메일로 보낸다. */
export async function POST(request: Request) {
  if (!dbConfigured()) return fail(503, "지금은 알림을 등록할 수 없습니다.");
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return fail(400, "요청 형식이 올바르지 않습니다.");
  }

  const email = (body.email ?? "").trim().toLowerCase();
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(400, "이메일 주소를 다시 확인해 주세요.");
  }
  if (typeof body.year !== "number" || !ADMISSION_YEARS.includes(body.year)) {
    return fail(400, "학번을 다시 선택해 주세요.");
  }
  const termId = body.termId;
  if (!validTermId(termId)) {
    return fail(400, "졸업 예정 시기를 다시 선택해 주세요.");
  }
  const known = new Set<string>([...buildExams(null, "global").map((e) => e.id), ALT_ID]);
  const exams = [...new Set(body.exams ?? [])].filter((id) => known.has(id));
  if (exams.length === 0) return fail(400, "알림을 받을 인증 방법을 하나 이상 선택해 주세요.");
  const dept = typeof body.dept === "string" ? body.dept.slice(0, 100) : null;

  try {
    const sub = await registerSubscriber({
      email,
      admissionYear: body.year,
      dept,
      termId,
      exams,
      choices: cleanChoices(body.choices, exams),
    });
    const link = `${baseUrlOf(request)}/me/${sub.token}`;

    // 메일 설정 전(개발 중)에는 링크를 화면에 바로 보여 준다.
    // 설정된 뒤에는 메일로만 보낸다. 남의 이메일을 넣어 그 사람 링크를 얻지 못하게 하기 위해서다.
    if (!mailConfigured()) return Response.json({ mailed: false, link });

    const sent = await sendMail({
      to: email,
      subject: "[졸업영어 내비] 내 일정 링크가 도착했습니다",
      lines: [
        "졸업 영어인증 알림을 등록했습니다.",
        "",
        "아래 링크에서 내 일정을 다시 열고, 접수·응시·성적 확인·인증 신청을 체크할 수 있습니다.",
        termId === LATER_TERM
          ? "접수 마감 14일 전, 3일 전, 당일과 성적 발표일에 알려드립니다."
          : "접수 마감과 인증 신청 권장일의 14일 전, 3일 전, 당일에 알려드립니다.",
        "",
        "이 링크는 본인 전용 주소입니다. 다른 사람에게 전달하지 마세요.",
      ],
      button: { label: "내 일정 열기", url: link },
    });
    if (!sent.ok) return fail(502, `등록은 됐지만 메일을 보내지 못했습니다. (${sent.error})`);
    return Response.json({ mailed: true });
  } catch (error) {
    return fail(500, error instanceof Error ? error.message : "알림을 등록하지 못했습니다.");
  }
}
