"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, CircleDot, CheckCircle2, Megaphone } from "lucide-react";
import { useT } from "@/components/i18n";
import { cx } from "@/components/ui";
import { markReadAction } from "./actions";

export interface InboxEntry {
  id: string;
  title: string;
  body: string;
  author: string | null;
  href: string | null;
  publishedLabel: string;
  publishedIso: string;
  read: boolean;
}

/** Dated inbox. Opening an unread item marks it read once the server confirms. */
export function InboxList({ slug, items }: { slug: string; items: InboxEntry[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const toggle = async (item: InboxEntry) => {
    const next = open === item.id ? null : item.id;
    setOpen(next);
    if (!next || item.read || readIds.has(item.id)) return;
    setError(null);
    try {
      const res = await markReadAction(slug, item.id);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setReadIds((s) => new Set(s).add(item.id));
      router.refresh(); // update the unread badge in the shell
    } catch {
      setError(t("comms.inbox.readError"));
    }
  };

  return (
    <>
      {error && (
        <p role="alert" className="mb-3 rounded-lg border border-warn/30 bg-warn-50 px-4 py-3 text-sm text-warn">
          {error}
        </p>
      )}
      <ul aria-label={t("comms.inbox.listLabel")} className="divide-y divide-line">
        {items.map((item) => {
          const isRead = item.read || readIds.has(item.id);
          const expanded = open === item.id;
          const panelId = `inbox-panel-${item.id}`;
          return (
            <li key={item.id} className={cx(!isRead && "bg-brand-50/40")}>
              <h2>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  onClick={() => toggle(item)}
                  className="flex min-h-11 w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-700 sm:px-5"
                >
                  <Megaphone aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-ink-muted" />
                  <span className="min-w-0 flex-1">
                    <span className={cx("block break-words text-sm text-ink", !isRead && "font-semibold")}>{item.title}</span>
                    <span className="mt-0.5 block text-xs text-ink-muted">
                      <time dateTime={item.publishedIso}>{item.publishedLabel}</time>
                      {" · "}
                      {item.author ? t("comms.inbox.from", { name: item.author }) : t("comms.inbox.fromInstitution")}
                    </span>
                  </span>
                  {isRead ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-muted">
                      <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                      {t("comms.inbox.read")}
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-100 bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-800">
                      <CircleDot aria-hidden className="h-3.5 w-3.5" />
                      {t("comms.inbox.unread")}
                    </span>
                  )}
                  <ChevronDown aria-hidden className={cx("mt-0.5 h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ease-out", expanded && "rotate-180")} />
                  <span className="sr-only">{expanded ? t("comms.inbox.close") : t("comms.inbox.open")}</span>
                </button>
              </h2>
              <div id={panelId} hidden={!expanded} className="animate-reveal px-4 pb-4 pl-12 sm:px-5 sm:pl-13">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{item.body}</p>
                {item.href && (
                  <Link href={item.href} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline">
                    {t("comms.inbox.openLink")}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
