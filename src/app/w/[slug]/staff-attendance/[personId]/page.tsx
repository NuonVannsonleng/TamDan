import { notFound } from "next/navigation";
import { getWorkspace } from "@/server/workspace";
import { can, moduleEnabled } from "@/server/access/context";
import { PersonMonth } from "../person-month";

export const metadata = { title: "Staff attendance record" };

export default async function StaffPersonPage({ params, searchParams }: { params: Promise<{ slug: string; personId: string }>; searchParams: Promise<{ month?: string | string[] }> }) {
  const { slug, personId } = await params;
  const { month } = await searchParams;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "staffAttendance") || !can(ctx, "staffAttendance.manage")) notFound();
  return <PersonMonth ctx={ctx} personId={personId} month={month} path={`/w/${slug}/staff-attendance/${personId}`} />;
}
