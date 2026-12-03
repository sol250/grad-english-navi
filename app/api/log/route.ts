import { ADMISSION_YEARS, GRAD_TERMS, buildExams } from "@/lib/data";
import { db, dbConfigured } from "@/lib/db";

/** 기록하는 단계 이름. 화면 단계와, 알림 등록을 마친 순간이다. */
const STEPS = new Set(["start", "input", "criteria", "exams", "plan", "notify", "subscribed"]);

type Body = {
  visit?: unknown;
  step?: unknown;
  year?: unknown;
  dept?: unknown;
  termId?: unknown;
  exams?: unknown;
};

const done = () => new Response(null, { status: 204 });

/**
 * 익명 사용 기록. 어느 단계까지 갔는지와 고른 학번·학과·졸업 학기·시험만 남긴다.
 * 이메일, 이름, 접속 주소는 남기지 않는다. 기록이 실패해도 화면에는 영향을 주지 않는다.
 */
export async function POST(request: Request) {
  if (!dbConfigured()) return done();
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return done();
  }
  const visit = typeof body.visit === "string" && /^[0-9a-f-]{36}$/.test(body.visit) ? body.visit : null;
  const step = typeof body.step === "string" && STEPS.has(body.step) ? body.step : null;
  if (!visit || !step) return done();

  const known = new Set<string>(buildExams(null, "global").map((e) => e.id));
  const exams = Array.isArray(body.exams)
    ? [...new Set(body.exams.filter((x): x is string => typeof x === "string" && known.has(x)))]
    : [];
  try {
    await db()
      .from("usage_events")
      .insert({
        visit_id: visit,
        step,
        admission_year:
          typeof body.year === "number" && ADMISSION_YEARS.includes(body.year) ? body.year : null,
        dept: typeof body.dept === "string" ? body.dept.slice(0, 100) : null,
        term_id:
          typeof body.termId === "string" && GRAD_TERMS.some((t) => t.id === body.termId)
            ? body.termId
            : null,
        exams,
      });
  } catch {
    // 기록용 표가 아직 없거나 DB가 잠시 안 되더라도 조용히 넘어간다.
  }
  return done();
}
