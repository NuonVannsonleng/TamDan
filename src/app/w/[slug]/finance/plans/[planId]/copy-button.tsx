"use client";
import type { ReactNode } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import type { ActionResult } from "@/server/errors";

/** Copies a plan and opens the new draft. */
export function CopyPlanButton({ action, slug, planId, name, children }: { action: (fd: FormData) => Promise<ActionResult<{ id: string }>>; slug: string; planId: string; name: string; children: ReactNode }) {
  return (
    <ActionForm action={action} className="inline-block" redirectTo={(d) => `/w/${slug}/finance/plans/${(d as { id: string }).id}`}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="planId" value={planId} />
      <input type="hidden" name="name" value={name} />
      <SubmitButton variant="secondary">{children}</SubmitButton>
    </ActionForm>
  );
}
