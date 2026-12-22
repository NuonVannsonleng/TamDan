// Where a webhook may go, and the two ways of "sending" one.
//
// REAL SENDING IS OFF. The default sender is simulated: nothing leaves TamDan. The HTTPS sender is
// used only when TAMDAN_WEBHOOKS_LIVE=1, which needs the product owner's authorization.
//
// An endpoint address is typed by a customer and called by our server, so it must never reach our
// own network (SSRF). The host name is resolved here, every address it has must be public, and the
// connection goes to exactly the address that was checked, so a second DNS answer can't change it.
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, isIPv4 } from "node:net";

const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 16 * 1024;

// ───────────── Addresses ─────────────

const blocked4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], // this host
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT, also some cloud metadata services
  ["127.0.0.0", 8],
  ["168.63.129.16", 32], // Azure platform address, public by number only
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relays
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const)
  blocked4.addSubnet(net, bits, "ipv4");

const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const blocked6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23], // protocol assignments, including Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4: carries an IPv4 address
  ["3fff::", 20], // documentation
] as const)
  blocked6.addSubnet(net, bits, "ipv6");

/**
 * True only for addresses on the public internet. For IPv6 the global range is allowed and all else
 * refused: loopback, link-local, private, multicast, and forms that carry an IPv4 address
 * (::ffff:0:0/96, ::/96, 64:ff9b::/96).
 */
export function isPublicAddress(ip: string): boolean {
  if (isIPv4(ip)) return !blocked4.check(ip, "ipv4");
  if (isIP(ip) !== 6 || ip.includes("%")) return false;
  return global6.check(ip, "ipv6") && !blocked6.check(ip, "ipv6");
}

const LOCAL_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa)$/;

/** The parsed address, or the message key of what is wrong with it. */
export function checkWebhookUrl(raw: string): { url: URL } | { error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: "integrations.error.urlInvalid" };
  }
  if (url.protocol !== "https:") return { error: "integrations.error.urlHttps" };
  if (url.username || url.password) return { error: "integrations.error.urlCredentials" };
  if (url.port) return { error: "integrations.error.urlPort" };
  // URL() has already turned forms like 0x7f.1 and 2130706433 into a dotted address.
  const host = url.hostname.replace(/\.$/, "");
  if (host.startsWith("[") || isIP(host) || !host.includes(".") || LOCAL_NAME.test(host)) return { error: "integrations.error.urlHost" };
  if (url.hash) return { error: "integrations.error.urlInvalid" };
  return { url };
}

// ───────────── Senders ─────────────

export interface OutgoingWebhook {
  url: string;
  headers: Record<string, string>;
  body: string;
}
/** temporary: tried again later. permanent: this address is refused, trying again can't help. */
export type WebhookResult =
  | { outcome: "delivered"; code: number | null }
  | { outcome: "temporary" | "permanent"; reason: WebhookFailure; code?: number };
export type WebhookFailure = "http_status" | "redirect" | "timeout" | "connection" | "dns" | "address_not_allowed" | "simulated_failure";

export interface WebhookSender {
  /** Nothing leaves TamDan. Screens must say so. */
  simulated: boolean;
  send(w: OutgoingWebhook): Promise<WebhookResult>;
}

/**
 * SIMULATED. Sends nothing and reports success, except for reserved names that start with "fail."
 * and end in .example or .test: those fail, so failures and retries can be tried out.
 */
export const simulatedSender: WebhookSender = {
  simulated: true,
  async send(w) {
    if (/^fail\..+\.(example|test)$/.test(new URL(w.url).hostname)) return { outcome: "temporary", reason: "simulated_failure" };
    return { outcome: "delivered", code: null };
  },
};

export interface SenderDeps {
  resolve(host: string): Promise<{ address: string; family: number }[]>;
  request: typeof httpsRequest;
  timeoutMs?: number;
}

/** The real sender. `deps` are replaced in tests, which never use the network. */
export function createHttpsSender(deps: SenderDeps = { resolve: (host) => dnsLookup(host, { all: true }), request: httpsRequest }): WebhookSender {
  return {
    simulated: false,
    async send(w) {
      const checked = checkWebhookUrl(w.url);
      if ("error" in checked) return { outcome: "permanent", reason: "address_not_allowed" };
      const { url } = checked;
      // One limit for everything: finding the address, connecting, sending and the answer.
      const abort = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<WebhookResult>((done) => {
        timer = setTimeout(() => {
          abort.abort();
          done({ outcome: "temporary", reason: "timeout" });
        }, deps.timeoutMs ?? TIMEOUT_MS);
      });
      const attempt = async (): Promise<WebhookResult> => {
        let found: { address: string; family: number }[];
        try {
          found = await deps.resolve(url.hostname);
        } catch {
          return { outcome: "temporary", reason: "dns" };
        }
        if (abort.signal.aborted) return { outcome: "temporary", reason: "timeout" };
        if (!found.length) return { outcome: "temporary", reason: "dns" };
        if (!found.every((a) => isPublicAddress(a.address))) return { outcome: "permanent", reason: "address_not_allowed" };
        const target = found.find((a) => a.family === 4) ?? found[0];
        return post(deps.request, url, target, w, abort.signal);
      };
      try {
        return await Promise.race([attempt(), deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function post(request: typeof httpsRequest, url: URL, target: { address: string; family: number }, w: OutgoingWebhook, signal: AbortSignal): Promise<WebhookResult> {
  return new Promise((done) => {
    const failed = () => done({ outcome: "temporary", reason: signal.aborted ? "timeout" : "connection" });
    try {
      const req = request(
        {
          host: url.hostname,
          servername: url.hostname,
          port: 443,
          path: url.pathname + url.search,
          method: "POST",
          headers: { ...w.headers, "Content-Length": String(Buffer.byteLength(w.body)) },
          agent: false,
          rejectUnauthorized: true,
          signal,
          // Connect to the address that was checked, whatever DNS says by now.
          lookup: (_host, opts, cb) => {
            if (opts.all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [target]);
            else cb(null, target.address, target.family);
          },
        },
        (res) => {
          const code = res.statusCode ?? 0;
          // Redirects are never followed: the new address would not have been checked.
          done(code >= 200 && code < 300 ? { outcome: "delivered", code } : { outcome: "temporary", reason: code >= 300 && code < 400 ? "redirect" : "http_status", code });
          // The body is thrown away, and an endless one is cut off.
          let size = 0;
          const stop = setTimeout(() => res.destroy(), 1000);
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > MAX_RESPONSE_BYTES) res.destroy();
          });
          res.on("error", () => {});
          res.on("close", () => clearTimeout(stop));
        },
      );
      req.on("error", failed);
      req.end(w.body);
    } catch {
      failed();
    }
  });
}

export const webhooksLive = () => process.env.TAMDAN_WEBHOOKS_LIVE === "1";
export const currentSender = (): WebhookSender => (webhooksLive() ? createHttpsSender() : simulatedSender);
