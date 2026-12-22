import { notFound } from "next/navigation";
import { getWorkspace } from "@/server/workspace";
import { moduleEnabled } from "@/server/access/context";
import { PersonMonth } from "../person-month";

export const metadata = { title: "My staff attendance" };

export default async function MyStaffAttendancePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ month?: string | string[] }> }) {
  const { slug } = await params;
  const { month } = await searchParams;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "staffAttendance") || !ctx.isEmployee) notFound();
  return <PersonMonth ctx={ctx} personId={ctx.personId} month={month} path={`/w/${slug}/staff-attendance/mine`} own />;
}
