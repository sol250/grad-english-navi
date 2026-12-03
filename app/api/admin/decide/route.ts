import { isAdmin } from "@/lib/adminAuth";
import { approveExtraction, rejectExtraction } from "@/lib/ai/store";
import { baseUrlOf, notifyScheduleChanges } from "@/lib/reminders";

type Body = { id?: string; action?: "approve" | "reject" };

export async function POST(request: Request) {
  if (!isAdmin(request)) {
    return Response.json({ error: "운영자 비밀 문자열이 맞지 않아요." }, { status: 401 });
  }
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않아요." }, { status: 400 });
  }
  if (!body.id || (body.action !== "approve" && body.action !== "reject")) {
    return Response.json({ error: "id 와 action 이 필요해요." }, { status: 400 });
  }
  try {
    if (body.action === "reject") {
      await rejectExtraction(body.id);
      return Response.json({ status: "rejected" });
    }
    const summary = await approveExtraction(body.id);
    // 이미 안내하던 회차의 날짜가 바뀌었으면, 그 시험을 고른 학생에게 알린다.
    // 알림이 실패해도 승인 자체는 끝난 것이므로 결과에만 적는다.
    let notified: { mailed: number; failed: number } | { error: string } = { mailed: 0, failed: 0 };
    if (summary.changes.length > 0) {
      try {
        const sent = await notifyScheduleChanges(summary.changes, baseUrlOf(request));
        notified = { mailed: sent.mailed, failed: sent.failed };
      } catch (error) {
        notified = { error: error instanceof Error ? error.message : "변경 알림 실패" };
      }
    }
    return Response.json({ status: "approved", summary, notified });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "처리하지 못했어요." },
      { status: 500 },
    );
  }
}
