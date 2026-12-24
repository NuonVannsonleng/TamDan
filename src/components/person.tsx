// How people look in lists and on their own page. The circle with a person's initials carries a name
// for the browser, so it moves from the list into the profile when someone opens it.
import { ViewTransition, type ReactNode } from "react";
import Link from "next/link";
import { Avatar, cx } from "./ui";
import { hueOf } from "@/lib/hues";
import { MARK_D, MARK_HEIGHT, MARK_T, MARK_WIDTH } from "@/lib/logo";

export type PersonKind = "student" | "employee";

/** Use it at most once per person on a page: the browser refuses two pictures with the same name. */
export function PersonAvatar({ kind, id, name, size, className }: { kind: PersonKind; id: string; name: string; size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
  return (
    <ViewTransition name={`${kind}-${id}`} share="morph" default="none">
      <Avatar name={name} size={size} className={className} />
    </ViewTransition>
  );
}

/** The top of a profile: a cover in the person's own colour, their initials, name and main facts. */
export function ProfileCover({
  kind,
  id,
  name,
  localName,
  badges,
  facts,
  actions,
  back,
}: {
  kind: PersonKind;
  id: string;
  name: string;
  localName?: string | null;
  badges?: ReactNode;
  facts?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <div className="cover-still">
      {back && (
        <Link href={back.href} className="-mt-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {back.label}
        </Link>
      )}
      <header className="mb-5 overflow-hidden rounded-2xl border border-line bg-card card-shadow">
        <div aria-hidden data-hue={hueOf(name)} className="avatar no-print relative h-24 overflow-hidden sm:h-32">
          <svg viewBox={`0 0 ${MARK_WIDTH} ${MARK_HEIGHT}`} className="absolute -right-6 -top-10 h-56 w-auto fill-white opacity-10 sm:-top-14 sm:right-6 sm:h-72">
            <path d={MARK_T} />
            <path d={MARK_D} />
          </svg>
        </div>
        <div className="px-4 pb-4 sm:flex sm:items-end sm:gap-5 sm:px-6 sm:pb-5">
          <span className="relative -mt-12 inline-flex shrink-0 rounded-full bg-card p-1 sm:-mt-14">
            <PersonAvatar kind={kind} id={id} name={name} size="xl" />
          </span>
          <div className="mt-2 min-w-0 flex-1 sm:mt-3">
            <h1 className="break-words text-2xl font-bold tracking-tight text-heading sm:text-[1.75rem] sm:leading-9">
              {name}
              {localName && localName !== name && (
                <span lang="km" className="ml-2 inline-block text-lg font-medium text-ink-muted">
                  {localName}
                </span>
              )}
            </h1>
            {facts && <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted">{facts}</div>}
            {badges && <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">{badges}</div>}
          </div>
          {actions && <div className="mt-4 flex flex-wrap gap-2 empty:hidden sm:mt-0">{actions}</div>}
        </div>
      </header>
    </div>
  );
}

/** The grey shapes under a cover while the rest of a profile is on its way. */
export function ProfileRest() {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <div className="skeleton h-11 w-72 max-w-full rounded-xl" />
        <div className="skeleton h-40 rounded-2xl" />
        <div className="skeleton h-56 rounded-2xl" />
      </div>
      <div className={cx("skeleton hidden h-48 rounded-2xl lg:block")} />
    </div>
  );
}
