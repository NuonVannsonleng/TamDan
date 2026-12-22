// Synthetic certificates for one demo institution (local development and tests only), made through
// the regular, permission-checked services. Run it after seedEvents, with both modules on.
import { randomUUID } from "node:crypto";
import type { WorkspaceCtx } from "../access/context";
import { issueCertificates, previewIssue, previewReissue, reissueCertificate, revokeCertificate, saveTemplate } from "../services/certificates";

export interface SeedCertificatesIds {
  /** Someone with certificates.manage for the whole institution: the registrar. */
  registrar: WorkspaceCtx;
  /** From seedEvents: over, with attendance recorded. */
  pastEventId: string;
  /** Current learners in order. Index 0 has an account. */
  learnerIds: string[];
}

export async function seedCertificates(ids: SeedCertificatesIds): Promise<void> {
  const { registrar: ctx, learnerIds, pastEventId } = ids;
  const template = async (name: string, title: string, body: string, language: "en" | "km" = "en") =>
    (await saveTemplate(ctx, { requestKey: randomUUID(), name, title, body, language, signatoryName: language === "km" ? "នាយក ដេម៉ូ" : "Principal Demo", signatoryTitle: language === "km" ? "នាយកសាលា" : "Principal" })).id;
  const part = await template("Participation (example)", "Certificate of participation", "took part in {event}.\n\nIssued on {date}.");
  const merit = await template("Merit, Khmer (example)", "ប័ណ្ណសរសើរ", "បានខិតខំរៀនសូត្រយ៉ាងល្អ។\n\nចេញនៅថ្ងៃទី {date}។", "km");
  await template("Course completion (example)", "Certificate of completion", "completed {programme} at our school.\n\nIssued on {date}.");

  const target = { templateId: part, target: "event", eventId: pastEventId };
  const list = await previewIssue(ctx, target);
  const { issued } = await issueCertificates(ctx, {
    ...target,
    personIds: list.rows.filter((r) => r.state === "ready").map((r) => r.person_id),
    fingerprint: list.fingerprint,
    requestKey: randomUUID(),
  });
  const one = { templateId: merit, target: "person", personId: learnerIds[0] };
  const pre = await previewIssue(ctx, one);
  if (pre.rows[0].state === "ready") await issueCertificates(ctx, { ...one, personIds: [learnerIds[0]], fingerprint: pre.fingerprint, requestKey: randomUUID() });

  // One revoked and replaced, one revoked only.
  const others = issued.filter((r) => r.person_id !== learnerIds[0]);
  for (const [i, c] of others.slice(0, 2).entries()) {
    await revokeCertificate(ctx, { certificateId: c.id, reason: i ? "Issued by mistake (demo reason)" : "Name printed wrongly (demo reason)" });
    if (i) continue;
    const again = await previewReissue(ctx, { certificateId: c.id });
    await reissueCertificate(ctx, { certificateId: c.id, fingerprint: again.fingerprint, requestKey: randomUUID() });
  }
}
