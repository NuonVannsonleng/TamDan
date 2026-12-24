// Server-rendered row for a class session with its register state and the next action.
import { ClipboardCheck, Eye, MapPin, UserRoundCheck, Users } from "lucide-react";
import { ClassTile, LinkButton } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { hhmm } from "@/lib/dates";
import { RegisterBadge } from "./badges";

export interface SessionLike {
  id: string;
  section_name: string;
  course_name: string | null;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  room_name: string | null;
  status: "scheduled" | "cancelled";
  register_status: "draft" | "submitted" | null;
  teachers: string[];
  roster_size?: number;
  can_take?: boolean;
  cover_for?: string[];
  covered_by?: string[];
}

/** "Cover for …" for the substitute, "Covered by …" for everyone else who may see the session. */
export function CoverMark({ coverFor, coveredBy, t, className }: { coverFor?: string[]; coveredBy?: string[]; t: TFn; className?: string }) {
  const text = coverFor?.length ? t("leave.mark.coverFor", { name: coverFor.join(", ") }) : coveredBy?.length ? t("leave.mark.coveredBy", { name: coveredBy.join(", ") }) : null;
  if (!text) return null;
  return (
    <span className={className ?? "mt-0.5 flex items-start gap-1.5 text-sm font-medium break-words text-brand-800"}>
      <UserRoundCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </span>
  );
}

export function sessionTitle(s: { section_name: string; course_name: string | null }) {
  return s.course_name && s.course_name !== s.section_name ? `${s.course_name} · ${s.section_name}` : s.section_name;
}

export function SessionCard({ s, base, t, showCampus, prominent }: { s: SessionLike; base: string; t: TFn; showCampus?: boolean; prominent?: boolean }) {
  const href = `${base}/attendance/${s.id}`;
  const takeable = !!s.can_take && s.status === "scheduled" && s.register_status !== "submitted";
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="flex min-w-0 gap-3">
        <ClassTile name={s.section_name} className="mt-0.5" />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold tabular-nums text-ink">
              {hhmm(s.start_time)}–{hhmm(s.end_time)}
            </span>
            <RegisterBadge sessionStatus={s.status} registerStatus={s.register_status} />
          </p>
          <p className="mt-0.5 font-medium break-words text-ink">{sessionTitle(s)}</p>
          <CoverMark coverFor={s.cover_for} coveredBy={s.covered_by} t={t} />
          <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-ink-muted">
            <span>{s.teachers.length ? s.teachers.join(", ") : t("attendance.list.noTeacher")}</span>
            {(s.room_name || showCampus) && (
              <span className="inline-flex items-center gap-1">
                <MapPin aria-hidden className="h-3.5 w-3.5" />
                {[s.room_name, showCampus ? s.campus_name : null].filter(Boolean).join(" · ")}
              </span>
            )}
            {s.roster_size !== undefined && (
              <span className="inline-flex items-center gap-1">
                <Users aria-hidden className="h-3.5 w-3.5" />
                {t("attendance.list.learners", { count: s.roster_size })}
              </span>
            )}
          </p>
        </div>
      </div>
      {s.status === "scheduled" &&
        (takeable ? (
          <LinkButton href={href} size={prominent ? "lg" : "md"} className="w-full sm:w-auto">
            <ClipboardCheck aria-hidden className="h-5 w-5" />
            {s.register_status === "draft" ? t("attendance.list.continue") : t("attendance.list.take")}
          </LinkButton>
        ) : (
          <LinkButton href={href} variant="secondary" className="w-full sm:w-auto">
            <Eye aria-hidden className="h-4 w-4" />
            {t("attendance.list.view")}
          </LinkButton>
        ))}
    </li>
  );
}
