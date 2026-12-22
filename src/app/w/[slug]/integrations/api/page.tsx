import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { appUrl } from "@/server/auth/mail";
import { DEFAULT_PAGE, KEY_LIMIT, MAX_PAGE } from "@/server/services/public-api";
import { API_SCOPES, type ApiScope } from "@/lib/integrations";
import { Code, IntegrationsOff } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("integrations.api.title") };
}

/** Not a key: too short to pass even the format check. */
const FAKE_KEY = "tdk_EXAMPLE-NOT-A-REAL-KEY";
/** Kept equal to the answers by tests/integrations.test.ts. */
const FIELDS: Record<ApiScope, string> = {
  students: "id, name, local_name, number, status, campus {id, name}, classes [{id, name}]",
  employees: "id, name, local_name, number, status, campuses [{id, name}]",
  classes: "id, name, kind, status, course {id, code, name} | null, campus {id, name}",
  enrollments: "id, student_id, class {id, name}, status",
  attendance: "id, date, status, student_id, class {id, name}, session_id",
};
const ANSWER = `{
  "data": [
    {
      "id": "6f1c0a52-3c5e-4a55-9d0a-0d6f6f0b7a11",
      "date": "2026-09-01",
      "status": "present",
      "student_id": "0b7de9a4-55f1-4d0e-8f0c-3a4f6c1f2b90",
      "class": { "id": "c2a7…", "name": "Grade 7A" },
      "session_id": "91be…"
    }
  ],
  "next_cursor": null
}`;
const VERIFY = `const { createHmac, timingSafeEqual } = require("node:crypto");

function isFromTamDan(header, rawBody, secret) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac("sha256", secret).update(t + "." + rawBody).digest();
  const given = Buffer.from(v1 ?? "", "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}`;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card aria-labelledby={id}>
      <CardHeader id={id} title={title} />
      <div className="space-y-3 px-4 py-4 text-sm text-ink sm:px-5">{children}</div>
    </Card>
  );
}
const Terms = ({ items }: { items: [string, string][] }) => (
  <dl className="space-y-3">
    {items.map(([k, v]) => (
      <div key={k}>
        <dt>
          <code className="break-all text-xs font-semibold">{k}</code>
        </dt>
        <dd className="break-words text-ink-muted">{v}</dd>
      </div>
    ))}
  </dl>
);

export default async function ApiReferencePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!can(ctx, "integrations.manage")) notFound();
  if (!moduleEnabled(ctx, "integrations")) return <IntegrationsOff title={t("integrations.api.title")} t={t} />;
  const k = (x: string, v?: Record<string, number>) => t(`integrations.api.${x}`, v);
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title={k("title")} description={k("intro")} back={{ href: `/w/${slug}/integrations`, label: t("integrations.back") }} />
      <Section id="request" title={k("request")}>
        <p>{k("requestBody")}</p>
        <Code label={k("request")}>{`curl "${appUrl("/api/v1/attendance?from=2026-09-01&to=2026-09-30&limit=100")}" \\\n  -H "Authorization: Bearer ${FAKE_KEY}"`}</Code>
      </Section>
      <Section id="answer" title={k("answer")}>
        <p>{k("answerBody")}</p>
        <Code label={k("answer")}>{ANSWER}</Code>
      </Section>
      <Section id="resources" title={k("resources")}>
        <Terms items={API_SCOPES.map((s) => [`GET /api/v1/${s}`, FIELDS[s]])} />
      </Section>
      <Section id="parameters" title={k("parameters")}>
        <Terms items={[["limit", k("limit", { default: DEFAULT_PAGE, max: MAX_PAGE })], ["cursor", k("cursor")], ["from, to", k("dates")]]} />
      </Section>
      <Section id="errors" title={k("errors")}>
        <Terms items={[["400", k("e400")], ["401", k("e401")], ["403", k("e403")], ["429", k("e429", { n: KEY_LIMIT })]]} />
        <Code label={k("errors")}>{`{ "error": { "code": "missing_scope", "message": "This key may not read students." } }`}</Code>
      </Section>
      <Section id="webhooks" title={k("hooks")}>
        <p>{k("hooksBody")}</p>
        <Terms items={[["TamDan-Signature: t=…,v1=…", k("hSignature")], ["TamDan-Delivery", k("hDelivery")], ["TamDan-Event", k("hEvent")]]} />
        <h3 className="font-medium">{k("verify")}</h3>
        <Code label={k("verify")}>{VERIFY}</Code>
      </Section>
    </div>
  );
}
