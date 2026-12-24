"use client";
// Opening a person. The name that was pressed is kept in this tab's memory, so the profile can show its
// cover at once while the server still answers. It is never stored: a reload forgets it.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { useT } from "./i18n";
import { ProfileCover, ProfileRest, type PersonKind } from "./person";

type Person = { kind: PersonKind; id: string; name: string };
let opened: Person | null = null;

export function PersonLink({ person, onClick, ...p }: ComponentProps<typeof Link> & { person: Person }) {
  return (
    <Link
      {...p}
      onClick={(e) => {
        opened = person;
        onClick?.(e);
      }}
    />
  );
}

/** loading.tsx of a profile. Pages below the profile, such as "edit", get plain shapes. */
export function ProfileLoading() {
  const t = useT();
  const path = usePathname();
  const known = opened && path.endsWith(`/${opened.id}`) ? opened : null;
  return (
    <div role="status" aria-live="polite">
      {known ? (
        <div aria-hidden className="pt-9">
          <ProfileCover {...known} facts={<span className="skeleton my-0.5 inline-block h-4 w-48 rounded" />} />
        </div>
      ) : (
        <div className="skeleton mb-5 h-56 rounded-2xl" />
      )}
      <ProfileRest />
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
