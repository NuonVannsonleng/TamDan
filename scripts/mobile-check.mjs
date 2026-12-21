// Phone-layout and basic accessibility check: headless Chrome over the DevTools protocol, no extra
// packages. Emulates a 360x780 touch screen, signs in through the local demo switcher (dev server with
// TAMDAN_DEV_TOOLS=1 and demo data loaded), then for each path records horizontal overflow, small tap
// targets, page language, h1/heading order, unlabelled controls, nameless buttons/links, missing alt
// text, duplicate ids and untranslated message keys, and saves a screenshot.
//
// Usage: node scripts/mobile-check.mjs <outDir> "<Demo name>" /w/sunrise-demo /w/sunrise-demo/students ...
//   TD_LOCALE=km   check the Khmer interface
//   CHROME_PATH=…  Chrome executable (default: standard Windows install path)
//   On Git Bash, prefix with MSYS_NO_PATHCONV=1 so /w/... paths are not rewritten.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const [outDir, demoName, ...paths] = process.argv.slice(2);
const BASE = process.env.APP_URL || "http://localhost:3000";
const chromePath = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "td-mobile-"));
const port = 9333;
const chrome = spawn(chromePath, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 40; i++) {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const page = targets.find((t) => t.type === "page");
    if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); break; }
  } catch {}
  await sleep(250);
}
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const go = async (url) => {
  const r = await send("Page.navigate", { url });
  if (r.result?.errorText) console.error("navigate error", url, r.result.errorText);
  for (let i = 0; i < 40; i++) { await sleep(250); const st = await evaluate("document.readyState + ' ' + location.pathname"); if (st && st.startsWith("complete") && st.endsWith(new URL(url).pathname)) break; }
  await sleep(1200);
};

await send("Page.enable");
await send("Network.enable");
if (process.env.TD_LOCALE) await send("Network.setCookie", { name: "td_locale", value: process.env.TD_LOCALE, url: BASE });
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true });

// Sign in through the local demo switcher (dev tools only).
await go(`${BASE}/dev/demo`);
const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith(' ${demoName}')); if (!b) return false; b.click(); return true; })()`);
for (let i = 0; i < 40; i++) { await sleep(250); const p = await evaluate('location.pathname'); if (p && p.startsWith('/w/')) break; }
await sleep(1500);
fs.mkdirSync(outDir, { recursive: true });
const report = { signedIn: clicked, pages: [] };
for (const p of paths) {
  await go(BASE + p);
  const info = await evaluate(`(() => {

    const named = (el) => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent || el.textContent || el.title || el.querySelector('img[alt]')?.alt || '').trim();
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && (r.width > 0 || r.height > 0); };
    const unlabeled = [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(el => vis(el) && !(el.labels && el.labels.length) && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.title).map(el => el.tagName.toLowerCase() + '[' + (el.name || el.type) + ']');
    const nameless = [...document.querySelectorAll('button, a[href], [role=button]')].filter(el => vis(el) && !named(el)).map(el => el.tagName.toLowerCase() + ' ' + (el.getAttribute('href') || el.className).toString().slice(0, 40));
    const noAlt = [...document.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).length;
    const ids = [...document.querySelectorAll('[id]')].map(e => e.id); const dupIds = ids.filter((v, i) => ids.indexOf(v) !== i);
    const hs = [...document.querySelectorAll('h1,h2,h3,h4')].map(h => +h.tagName[1]); const h1s = hs.filter(x => x === 1).length;
    const skips = hs.filter((h, i) => i > 0 && h > hs[i - 1] + 1).length;
    const a11y = { lang: document.documentElement.lang, h1s, headingSkips: skips, unlabeled: unlabeled.slice(0, 6), nameless: nameless.slice(0, 6), noAlt, dupIds: [...new Set(dupIds)].slice(0, 5), main: !!document.querySelector('main'), untranslated: (document.body.innerText.match(/\b[a-z]+\.[a-zA-Z]+\.[a-zA-Z.]+\b/g) || []).filter(k => /^(people|academics|attendance|comms|reports|setup|nav|common|error|v|role|label)\./.test(k)).slice(0, 5) };
    const vw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('body *')].filter(el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.right > vw + 1 && s.position !== 'fixed' && !el.closest('[data-scroll-x], .overflow-x-auto, table'); }).slice(0, 5).map(el => el.tagName.toLowerCase() + '.' + String(el.className).slice(0, 60));
    const small = [...document.querySelectorAll('a, button, input, select, textarea, [role=button]')].filter(el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && (r.height < 32) && !el.closest('nav[aria-label] p') && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'hidden'; }).slice(0, 6).map(el => (el.getAttribute('aria-label') || el.textContent || el.name || el.tagName).trim().slice(0, 30) + ' h=' + Math.round(el.getBoundingClientRect().height));
    return { url: location.pathname, title: document.title, scrollW: document.documentElement.scrollWidth, vw, overflowing: wide, smallTargets: small, h1: document.querySelector('h1')?.textContent, a11y };
  })()`);
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(outDir, p.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") + ".png");
  fs.writeFileSync(file, Buffer.from(shot.result.data, "base64"));
  report.pages.push({ ...info, file });
}
console.log(JSON.stringify(report, null, 2));
ws.close();
chrome.kill();
await sleep(500);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);
