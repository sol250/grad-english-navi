import { connection } from "next/server";
import { dbConfigured, type ScheduleData } from "@/lib/db";
import { loadSchedule } from "@/lib/schedule";

const EMPTY: ScheduleData = { sessions: [], rules: [], programs: [] };

/** 학생 화면이 쓰는 승인된 일정. 개인정보가 없는 공개 데이터다. */
export async function GET() {
  // 빌드할 때 한 번 만들어 두지 않고, 요청이 올 때마다 DB에서 읽는다.
  await connection();
  if (!dbConfigured()) return Response.json(EMPTY);
  try {
    return Response.json(await loadSchedule());
  } catch {
    // DB가 잠시 안 되더라도 학생 화면은 기본 일정으로 계속 동작해야 한다.
    return Response.json(EMPTY);
  }
}
