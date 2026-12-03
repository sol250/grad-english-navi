import type { Metadata } from "next";
import AdminConsole from "@/components/AdminConsole";

export const metadata: Metadata = {
  title: "운영자 · 졸업영어 내비",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminConsole />;
}
