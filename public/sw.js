// TamDan service worker. It keeps public files only, never personal records:
//  1. Build output, the interface text, fonts and icons, as they are used.
//  2. The offline page: the public, anonymous /offline HTML plus exactly the scripts, styles and
//     fonts and the text file that HTML names. Kept once a teacher prepares registers on this device.
// Everything else (pages, API responses, server actions) always goes to the network. When a page
// can't be reached at all, the browser is sent to /offline if that page is kept here.
// The registers themselves are in IndexedDB, encrypted (src/lib/offline/); this file never sees them.
const STATIC_CACHE = "tamdan-static-v2";
const STATIC = [/^\/_next\/static\//, /^\/i18n\/[a-z]+-[0-9a-f]+\.json$/, /^\/icons\//, /^\/manifest\.webmanifest$/];

// One cache per version of the offline page, named after its content. The page itself is stored
// last, so a cache that has it is complete; the previous one goes only after that.
const OFFLINE_PREFIX = "tamdan-offline-";
const OFFLINE_PAGE = "/offline";
const REFRESH_AFTER = 60 * 60 * 1000;
const ASSET = /(?:\/i18n\/[a-z]+-[0-9a-f]+\.json|\/_next\/static\/[^"'\\\s<>()]+?\.(?:js|css|woff2))(?:\?[^"'\\\s<>()]*)?(?=["'\\\s<>()])/g;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(STATIC_CACHE).then((c) => c.addAll(["/icons/icon.svg", "/icons/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE && !k.startsWith(OFFLINE_PREFIX)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// "keep-offline-page": a teacher is preparing; store the page now and answer when it is complete.
// "refresh-offline-page": sent when TamDan opens; renews a page already kept, at most hourly.
self.addEventListener("message", (e) => {
  const type = e.data && e.data.type;
  if (type !== "keep-offline-page" && type !== "refresh-offline-page") return;
  const port = e.ports && e.ports[0];
  e.waitUntil(
    keepOfflinePage(type === "keep-offline-page").then(
      (ok) => port && port.postMessage(ok),
      () => port && port.postMessage(false),
    ),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    e.respondWith(url.pathname === OFFLINE_PAGE ? openOfflinePage(req) : openPage(req, url));
    return;
  }
  if (!STATIC.some((re) => re.test(url.pathname))) return; // network only
  e.respondWith(
    caches.match(req, { ignoreVary: true }).then(async (hit) => {
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === "basic") {
        const copy = res.clone();
        caches.open(STATIC_CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }),
  );
});

/** Network only. Without a connection: on to the offline page, so its address and content agree. */
async function openPage(req, url) {
  try {
    return await fetch(req);
  } catch (err) {
    if (!(await keptOfflinePage())) throw err;
    // The way back, for workspace pages only: other addresses can carry one-time tokens.
    const from = url.pathname.startsWith("/w/") ? "?from=" + encodeURIComponent(url.pathname) : "";
    return Response.redirect(OFFLINE_PAGE + from, 302);
  }
}

/** Network first, but a weak signal doesn't keep a waiting class from its register. */
async function openOfflinePage(req) {
  const kept = await keptOfflinePage();
  if (!kept) return fetch(req);
  const slow = new Promise((resolve) => setTimeout(() => resolve(null), 3000));
  const res = await Promise.race([fetch(req).catch(() => null), slow]);
  return res && res.ok ? res : kept.page;
}

/** The newest complete copy, or null. */
async function keptOfflinePage() {
  let best = null;
  for (const name of await caches.keys()) {
    if (!name.startsWith(OFFLINE_PREFIX)) continue;
    const page = await (await caches.open(name)).match(OFFLINE_PAGE, { ignoreVary: true });
    const savedAt = page ? Number(page.headers.get("x-tamdan-saved")) : 0;
    if (page && (!best || savedAt > best.savedAt)) best = { name, page, savedAt };
  }
  return best;
}

let working = null;
function keepOfflinePage(asked) {
  working = working || storeOfflinePage(asked).finally(() => (working = null));
  return working;
}

async function storeOfflinePage(asked) {
  const kept = await keptOfflinePage();
  if (!kept && !asked) return false;
  if (kept && !asked && Date.now() - kept.savedAt < REFRESH_AFTER) return true;
  let name = null;
  try {
    // Without cookies: the server doesn't know who asks, so the page can't contain anyone's data.
    const res = await fetch(OFFLINE_PAGE, { credentials: "omit", cache: "no-store", redirect: "error" });
    const html = await res.text();
    if (!res.ok || !html.includes("data-offline-page")) throw new Error("not the offline page");
    const files = [...new Set((html.match(ASSET) || []).map((u) => u.replace(/&amp;/g, "&")))];
    if (!files.some((u) => /\.js(\?|$)/.test(u))) throw new Error("no scripts");
    name = OFFLINE_PREFIX + (await fingerprint(html));
    const cache = await caches.open(name);
    await Promise.all(files.map((u) => keepFile(cache, new URL(u, self.location.origin))));
    const headers = { "content-type": "text/html; charset=utf-8", "x-tamdan-saved": String(Date.now()) };
    for (const h of ["x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy", "content-security-policy"]) {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    }
    await cache.put(OFFLINE_PAGE, new Response(html, { headers }));
    for (const k of await caches.keys()) if (k.startsWith(OFFLINE_PREFIX) && k !== name) await caches.delete(k);
    return true;
  } catch {
    // Keep the last working copy; drop the half-finished one.
    if (name && (!kept || name !== kept.name)) await caches.delete(name);
    return !!kept;
  }
}

async function keepFile(cache, url) {
  if (url.origin !== self.location.origin || !STATIC.slice(0, 2).some((re) => re.test(url.pathname))) throw new Error("unexpected file");
  const res = await fetch(url.href, { credentials: "omit" });
  if (!res.ok) throw new Error("missing file");
  if (/\.css$/.test(url.pathname)) {
    const css = await res.clone().text();
    const fonts = [...css.matchAll(/url\(\s*["']?([^"')]+\.woff2[^"')]*)["']?\s*\)/g)].map((m) => new URL(m[1], url));
    await Promise.all(fonts.map((f) => keepFile(cache, f)));
  }
  await cache.put(url.href, res);
}

async function fingerprint(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
