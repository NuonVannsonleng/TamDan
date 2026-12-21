"use server";
// Import wizard actions (students and employees). Nothing is written to people records until the
// user confirms the exact rows; committing the same job again returns the first result.
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { invalid } from "@/server/errors";
import { commitImport, inspectImport, previewImport, type ImportKind } from "@/server/services/imports";

const kindOf = (fd: FormData): ImportKind => {
  const k = String(fd.get("kind") ?? "");
  if (k !== "students" && k !== "employees") throw invalid({ kind: "v.invalid" });
  return k;
};

export async function inspectImportAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(String(fd.get("slug") ?? ""));
    return inspectImport(ctx, kindOf(fd), String(fd.get("csv") ?? ""));
  });
}

export async function previewImportAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(String(fd.get("slug") ?? ""));
    let mapping: Record<string, string> = {};
    try {
      const m = JSON.parse(String(fd.get("mapping") ?? "{}"));
      if (m && typeof m === "object") for (const [k, v] of Object.entries(m)) if (typeof v === "string" && v) mapping[k] = v;
    } catch {
      mapping = {};
    }
    const job = await previewImport(ctx, kindOf(fd), String(fd.get("csv") ?? ""), mapping);
    return { id: job.id, rows: job.rows };
  });
}

export async function commitImportAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(String(fd.get("slug") ?? ""));
    let rows: number[] = [];
    try {
      const r = JSON.parse(String(fd.get("rows") ?? "[]"));
      if (Array.isArray(r)) rows = r.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    } catch {
      rows = [];
    }
    const jobId = String(fd.get("jobId") ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) throw invalid({ jobId: "v.invalid" });
    return commitImport(ctx, jobId, rows);
  });
}
