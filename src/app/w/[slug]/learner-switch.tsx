import Link from "next/link";
import { cx } from "@/components/ui";

/** Choose one of several linked learners. Shows nothing when there is only one. */
export function LearnerSwitch({ label, learners, selected, href }: { label: string; learners: { person_id: string; display_name: string }[]; selected: string; href: (personId: string) => string }) {
  if (learners.length < 2) return null;
  return (
    <nav aria-label={label} className="mb-5">
      <ul className="flex flex-wrap gap-2">
        {learners.map((l) => {
          const active = l.person_id === selected;
          return (
            <li key={l.person_id}>
              <Link
                href={href(l.person_id)}
                aria-current={active ? "page" : undefined}
                className={cx("inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium", active ? "border-brand-700 bg-brand-700 text-white" : "border-line bg-white text-ink hover:bg-surface-2")}
              >
                {l.display_name}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
