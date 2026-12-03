import { timingSafeEqual } from "node:crypto";

/** 운영자 요청인지 확인한다. ADMIN_SECRET 이 설정돼 있지 않으면 항상 거절한다. */
export function isAdmin(request: Request): boolean {
  const expected = process.env.ADMIN_SECRET;
  const given = request.headers.get("x-admin-secret");
  if (!expected || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
