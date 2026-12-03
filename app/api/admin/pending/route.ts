import { isAdmin } from "@/lib/adminAuth";
import { db } from "@/lib/db";

/** 승인 대기 중인 추출 결과와, 매일 확인하는 공지 주소 목록. */
export async function GET(request: Request) {
  if (!isAdmin(request)) {
    return Response.json({ error: "운영자 비밀 문자열이 맞지 않아요." }, { status: 401 });
  }
  try {
    const client = db();
    const [pending, sources] = await Promise.all([
      client
        .from("extractions")
        .select("id, source_url, result, checked, all_ok, created_at")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(20),
      client
        .from("sources")
        .select("id, url, auto_check, last_checked_at, last_changed_at, last_error")
        .order("created_at", { ascending: false }),
    ]);
    if (pending.error) throw new Error(pending.error.message);
    if (sources.error) throw new Error(sources.error.message);
    return Response.json({ pending: pending.data, sources: sources.data });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "목록을 가져오지 못했어요." },
      { status: 500 },
    );
  }
}
