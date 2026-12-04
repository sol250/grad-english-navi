import { timingSafeEqual } from "node:crypto";
import { checkExtraction } from "@/lib/ai/checks";
import { extractSchedule } from "@/lib/ai/extract";
import { fetchNotice } from "@/lib/ai/fetchNotice";
import { saveExtraction } from "@/lib/ai/store";
import { db, dbConfigured } from "@/lib/db";
import { notifyOperator, type OperatorNotice } from "@/lib/operator";
import { baseUrlOf, sendDailyReminders, type SendSummary } from "@/lib/reminders";
import { loadSchedule, todayInKorea } from "@/lib/schedule";

export const maxDuration = 300;

/** 한 번 실행에서 AI로 다시 읽을 공지 수. 실행 시간 한도를 넘지 않게 한다. */
const MAX_EXTRACTIONS = 3;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type SourceRow = { id: string; url: string; last_hash: string | null };
type SourceResult = {
  url: string;
  status: "same" | "changed" | "deferred" | "error";
  note?: string;
  /** changed 일 때: 뽑은 항목이 자동 검사를 모두 통과했는지 */
  allOk?: boolean;
};

/** 등록된 공지 주소를 다시 읽고, 내용이 바뀐 것만 AI로 추출해 승인 대기에 올린다. */
async function recheckSources(today: string): Promise<SourceResult[]> {
  const client = db();
  const { data, error } = await client
    .from("sources")
    .select("id, url, last_hash")
    .eq("auto_check", true)
    .order("last_checked_at", { ascending: true, nullsFirst: true });
  if (error) throw new Error(`공지 주소 목록을 가져오지 못했어요: ${error.message}`);

  let budget = MAX_EXTRACTIONS;
  const jobs = (data as SourceRow[]).map(async (source): Promise<SourceResult> => {
    const now = new Date().toISOString();
    try {
      const notice = await fetchNotice(source.url);
      if (notice.hash === source.last_hash) {
        await client.from("sources").update({ last_checked_at: now, last_error: null }).eq("id", source.id);
        return { url: source.url, status: "same" };
      }
      // 바뀐 공지가 많으면 나머지는 다음 실행으로 미룬다 (해시를 그대로 둬서 다시 잡힌다).
      if (budget <= 0) return { url: source.url, status: "deferred" };
      budget -= 1;
      const result = await extractSchedule(notice.text, source.url, today);
      const checked = checkExtraction(result, notice.text);
      await saveExtraction({
        sourceId: source.id,
        sourceUrl: source.url,
        sourceHash: notice.hash,
        result,
        checked,
      });
      await client
        .from("sources")
        .update({ last_hash: notice.hash, last_checked_at: now, last_changed_at: now, last_error: null })
        .eq("id", source.id);
      return { url: source.url, status: "changed", allOk: checked.allOk };
    } catch (e) {
      const note = e instanceof Error ? e.message : "알 수 없는 오류";
      await client.from("sources").update({ last_checked_at: now, last_error: note }).eq("id", source.id);
      return { url: source.url, status: "error", note };
    }
  });
  return Promise.all(jobs);
}

/** 매일 한 번 실행: 공지 재확인 + 마감 알림 메일. Vercel Cron 이 호출한다. */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "권한이 없어요." }, { status: 401 });
  if (!dbConfigured()) return Response.json({ error: "DB가 연결되지 않았어요." }, { status: 503 });

  const today = todayInKorea();
  let sources: SourceResult[] | { error: string };
  try {
    sources = await recheckSources(today);
  } catch (e) {
    sources = { error: e instanceof Error ? e.message : "공지 재확인 실패" };
  }
  // 승인 대기가 새로 생겼으면 운영자에게 알린다. 승인해야 학생 화면에 반영되기 때문이다.
  let operator: OperatorNotice | { error: string } = "none";
  if (Array.isArray(sources)) {
    try {
      operator = await notifyOperator(
        sources.filter((s) => s.status === "changed").map((s) => ({ url: s.url, allOk: s.allOk ?? false })),
        baseUrlOf(request),
      );
    } catch (e) {
      operator = { error: e instanceof Error ? e.message : "운영자 알림 실패" };
    }
  }
  let reminders: SendSummary | { error: string };
  try {
    reminders = await sendDailyReminders(await loadSchedule(), today, baseUrlOf(request));
  } catch (e) {
    reminders = { error: e instanceof Error ? e.message : "알림 발송 실패" };
  }
  return Response.json({ today, sources, operator, reminders });
}
