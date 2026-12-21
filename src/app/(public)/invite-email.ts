import "server-only";
import { previewInvitation } from "@/server/services/invitations";

/**
 * When sign-in or sign-up continues to an invitation (next=/invite/<token>), prefill the invited
 * address from the server. The email is never put in the URL, where it could reach logs or referrers.
 */
export async function invitedEmailFor(next: string | undefined): Promise<string | undefined> {
  const m = next?.match(/^\/invite\/([A-Za-z0-9_-]{16,128})$/);
  if (!m) return undefined;
  try {
    const p = await previewInvitation(m[1]);
    return p.state === "pending" ? p.email : undefined;
  } catch {
    return undefined;
  }
}
