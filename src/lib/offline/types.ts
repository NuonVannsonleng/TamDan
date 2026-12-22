// Shapes shared by the server (src/server/services/offline.ts) and the device (vault.ts, send.ts).
export const OFFLINE_MARKS = ["present", "late", "absent", "excused"] as const;
export type OfflineMark = (typeof OFFLINE_MARKS)[number];

/** Everything the device learns about a learner. Don't add to it: see docs/OFFLINE.md. */
export interface OfflineLearner {
  personId: string;
  displayName: string;
  localName: string | null;
  /** Tells two learners with one name apart. */
  studentNumber: string;
}

export interface OfflineSession {
  sessionId: string;
  label: string;
  date: string;
  startTime: string;
  endTime: string;
  /** Register version the teacher starts from; 0 = no register yet. */
  baseVersion: number;
  /** Sent with every attempt for this register, so a lost response never submits twice. */
  submitKey: string;
  learners: OfflineLearner[];
  /** Marks of an existing draft. */
  marks: { personId: string; status: OfflineMark }[];
}

export interface OfflinePack {
  userId: string;
  institutionId: string;
  institutionName: string;
  slug: string;
  timezone: string;
  date: string;
  /** Server clock (epoch ms), so a wrong clock on the phone doesn't move the expiry. */
  serverNow: number;
  /** End of the institution's day (epoch ms). */
  expiresAt: number;
  sessions: OfflineSession[];
  /** Today's registers left out because they are already submitted. */
  submittedCount: number;
}

export interface SendInput {
  userId: string;
  institutionId: string;
  sessionId: string;
  baseVersion: number;
  submitKey: string;
  /** true: submit the register. false: save a draft to finish online. */
  finished: boolean;
  marks: { personId: string; status: OfflineMark | null }[];
}

export interface ConflictRow {
  personId: string;
  /** null when the learner is not on the server's list. */
  displayName: string | null;
  studentNumber: string | null;
  mine: OfflineMark | null;
  server: OfflineMark | null;
}

/**
 * account    signed in as someone else, or in another institution
 * workspace  no longer a member of the workspace
 * access     may no longer take this register
 * module     the owner switched offline attendance off
 * readOnly   the workspace is read-only
 * cancelled  the session was cancelled
 */
export type RefusedReason = "account" | "workspace" | "access" | "module" | "readOnly" | "cancelled";

export type SendResult =
  /** left: draft marks not saved because the learner has left the class. */
  | { result: "sent"; draft: boolean; replay: boolean; version: number; at: number; left: number }
  | { result: "conflict"; submitted: boolean; rows: ConflictRow[] }
  | { result: "roster"; added: number; removed: number }
  | { result: "refused"; reason: RefusedReason }
  | { result: "signIn" };
