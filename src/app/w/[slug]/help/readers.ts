import type { TFn } from "@/lib/i18n";

/** Who can read a request in this topic, in one sentence. Safe on server and client. */
export function readersText(t: TFn, topic: { confidential: boolean; agents: string[] }, staff = false): string {
  const names = topic.agents.join(", ");
  if (topic.confidential) return names ? t(staff ? "help.readers.staffConfidential" : "help.readers.confidential", { names }) : t("help.readers.confidentialNobody");
  if (names) return t(staff ? "help.readers.staffAgents" : "help.readers.agents", { names });
  return t(staff ? "help.readers.staffManagers" : "help.readers.managers");
}
