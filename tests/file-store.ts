// A stand-in for the private bucket: the few answers of Supabase Storage that src/server/files.ts uses.
import http from "node:http";
import type { AddressInfo } from "node:net";

export async function startFileStore() {
  const objects = new Map<string, Buffer>();
  const store = { objects, bucket: null as null | { public: boolean }, down: false, url: "", close: () => new Promise((r) => server.close(r)) };
  const server = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const body = Buffer.concat(parts);
    const say = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    if (store.down) return say(503, { message: "down" });
    if (req.headers.apikey !== "test-secret" || req.headers.authorization !== "Bearer test-secret") return say(403, { message: "no" });
    const path = decodeURIComponent(req.url!).replace("/storage/v1/", "");
    if (path === "bucket/tamdan-files") return store.bucket ? say(200, store.bucket) : say(400, { error: "Bucket not found" });
    if (path === "bucket") return (store.bucket = { public: JSON.parse(body.toString()).public }), say(200, {});
    if (req.method === "DELETE" && path === "object/tamdan-files") {
      for (const k of JSON.parse(body.toString()).prefixes) objects.delete(k);
      return say(200, []);
    }
    const key = path.replace("object/tamdan-files/", "");
    if (req.method === "POST") return objects.has(key) ? say(409, {}) : (objects.set(key, body), say(200, {}));
    const found = objects.get(key);
    return found ? res.writeHead(200).end(found) : say(400, { statusCode: "404", error: "not_found" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  store.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, { TAMDAN_FILES: "supabase", SUPABASE_URL: store.url, SUPABASE_SERVICE_ROLE_KEY: "test-secret" });
  return store;
}
