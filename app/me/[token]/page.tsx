import type { Metadata } from "next";
import { Suspense } from "react";
import MyPlan from "@/components/MyPlan";

export const metadata: Metadata = {
  title: "내 일정 · 졸업영어 내비",
  robots: { index: false, follow: false },
  // 개인 링크가 다른 사이트로 새어 나가지 않게 한다.
  referrer: "no-referrer",
};

export default function MyPlanPage() {
  return (
    <Suspense fallback={null}>
      <MyPlan />
    </Suspense>
  );
}
