// Gives every page its Content-Security-Policy with a fresh nonce. Next.js reads the nonce from the
// request header and puts it on its own scripts. Access is NOT decided here: pages and services do that.
import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "@/lib/csp";

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === "development");
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

export const config = { matcher: ["/((?!api/|_next/|i18n/|icons/|sw\\.js|manifest\\.webmanifest|favicon\\.ico).*)"] };
