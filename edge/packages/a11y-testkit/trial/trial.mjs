// THROWAWAY (ACC-0003 plan, Risk 1): measure whether VoiceOver on macos-26
// and NVDA on windows-2025 start, and whether the planned stream listeners
// hear a live stream. Deleted before the real workflow lands.
//
// Usage: node trial.mjs <guidepup-dir>    (guidepup-dir has node_modules with
// @guidepup/guidepup and @guidepup/playwright)
import { createServer } from "node:http";
import { spawn, execFile } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { connect } from "node:tls";
import { platform } from "node:os";
import { webkit, chromium } from "@playwright/test";
// trial 2: Tab and Enter through Playwright too; walks start from the top; NVDA with and without --force-renderer-accessibility.

const gpDir = process.argv[2];
const req = createRequire(join(gpDir, "package.json"));
const gp = req("@guidepup/guidepup");
const navVO = req("@guidepup/playwright/lib/navigateVoiceOverToWebContent.js").navigateVoiceOverToWebContent;
const navNVDA = req("@guidepup/playwright/lib/navigateNVDAtoWebContent.js").navigateNVDAtoWebContent;
const nvdaPath = req("@guidepup/guidepup/lib/windows/NVDA/getGuidepupNVDAInstallationPath.js").getGuidepupNVDAInstallationPath;

const mac = platform() === "darwin";
const out = { os: platform(), image: process.env.ImageOS, imageVersion: process.env.ImageVersion, timings: {}, walks: {}, streams: [], notes: [] };
const t0 = Date.now();
const since = () => Date.now() - t0;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${(since() / 1000).toFixed(1)}s]`, ...a);

// ------------------------------------------------------------ the page
const PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Trial chat</title></head>
<body><header><nav aria-label="Main"><a href="/">Home</a></nav></header>
<main><h1>Trial chat</h1><h2>Ask the trial</h2>
<form id="f"><label for="q">Your question</label> <input id="q" type="text"> <button type="submit">Ask</button></form>
<p role="status" id="status"></p><div id="done"></div></main>
<footer><p>Trial footer</p></footer>
<script src="/t.js"></script></body></html>`;
// [ms after Enter, text, clear first]
const SCHEDULE = [
  [0, "Answering"],
  [1000, "Looked up the profile"],
  [2500, "The first paragraph of the trial answer."],
  [5500, "The second paragraph is a little longer than the first one, so it takes a while to speak."],
  [10000, "The third paragraph closes the answer."],
  [13500, "The third paragraph closes the answer.", true],
  [17000, "Short one"],
  [17400, "Short two"],
  [17700, "Short three"],
  [20000, "Answer complete"],
];
const SCRIPT = `const S=${JSON.stringify(SCHEDULE)};const st=document.getElementById("status");
document.getElementById("f").addEventListener("submit",(e)=>{e.preventDefault();
for(const [ms,t,clear] of S){setTimeout(()=>{if(clear){st.textContent="";setTimeout(()=>{st.textContent=t;},50);}else st.textContent=t;},ms);}
setTimeout(()=>{document.getElementById("done").dataset.done="1";},${SCHEDULE.at(-1)[0] + 100});});`;
const server = createServer((rq, rs) => {
  if (rq.url === "/t.js") { rs.writeHead(200, { "content-type": "text/javascript" }); rs.end(SCRIPT); return; }
  rs.writeHead(200, { "content-type": "text/html" }); rs.end(PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

// ------------------------------------------------------------ listeners
const VO_LOOP = `on esc(t)
  set AppleScript's text item delimiters to linefeed
  set parts to text items of t
  set AppleScript's text item delimiters to "\\\\n"
  set r to parts as text
  set AppleScript's text item delimiters to ""
  return r
end esc
set prev to ""
set n to 0
repeat
  set p to ""
  try
    tell application "VoiceOver"
      with transaction
        set p to content of last phrase
      end transaction
    end tell
  end try
  if p is missing value then set p to ""
  if p is not prev then
    log "P " & my esc(p)
    set prev to p
  end if
  set n to n + 1
  if n mod 20 is 0 then log "T " & n
  delay 0.1
end repeat`;

function voLoopListener(script) {
  const heard = []; const ticks = [];
  const child = spawn("/usr/bin/osascript", ["-"], { stdio: ["pipe", "ignore", "pipe"] });
  child.stdin.end(script);
  let buf = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d) => {
    buf += d; let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (line.startsWith("P ")) heard.push({ at: since(), text: line.slice(2) });
      else if (line.startsWith("T ")) ticks.push({ at: since(), n: Number(line.slice(2)) });
      else heard.push({ at: since(), other: line });
    }
  });
  return { heard, ticks, stop: () => child.kill() };
}

function voExecListener() {
  const heard = []; let reads = 0; let stopped = false; let prev = null; const start = since();
  const script = `tell application "VoiceOver"\nwith transaction\nreturn content of last phrase\nend transaction\nend tell`;
  (async () => {
    while (!stopped) {
      const p = await new Promise((r) => { const c = execFile("/usr/bin/osascript", [], (e, so) => r(e ? `!err ${e.message}` : so.replace(/\n$/, ""))); c.stdin.end(script); });
      reads++;
      if (p !== prev) { heard.push({ at: since(), text: p }); prev = p; }
    }
  })();
  return { heard, stop: () => { stopped = true; return { reads, ms: since() - start }; } };
}

function nvdaListener() {
  const heard = []; const other = []; let chunks = 0; let multi = 0; let buf = ""; let wrote = 0;
  const exe = nvdaPath();
  const ca = readFileSync(join(dirname(exe), "userConfig", "remoteAccess", "localRelay", "NvdaRemoteRelay.pem"));
  return new Promise((resolve, reject) => {
    const sock = connect(6837, "127.0.0.1", { ca: [ca], checkServerIdentity: () => undefined }, () => {
      sock.write(JSON.stringify({ type: "join", connection_type: "master", channel: "guidepup" }) + "\n");
      sock.write(JSON.stringify({ type: "protocol_version", version: 2 }) + "\n");
      wrote = 2;
    });
    sock.setEncoding("utf8");
    sock.on("error", reject);
    sock.on("data", (d) => {
      chunks++; buf += d; const lines = buf.split("\n"); buf = lines.pop();
      if (lines.filter((l) => l.trim()).length > 1) multi++;
      for (const l of lines) {
        if (!l.trim()) continue;
        let m; try { m = JSON.parse(l); } catch { other.push({ at: since(), bad: l.slice(0, 200) }); continue; }
        if (m.type === "speak") heard.push({ at: since(), text: m.sequence.filter((s) => typeof s === "string").map((s) => s.trim().replace(/\s\s+/g, " ")).join(", ") });
        else { other.push({ at: since(), type: m.type, m: JSON.stringify(m).slice(0, 200) }); if (m.type === "channel_joined") resolve(api); }
      }
    });
    const api = { heard, other, stats: () => ({ chunks, multi, wrote }), stop: () => sock.destroy() };
  });
}

// ------------------------------------------------------------ run
const reader = mac ? gp.voiceOver : gp.nvda;
const VO_LOOP_FAST = VO_LOOP.replace("delay 0.1", "delay 0.02");

async function pass(label, args) {
  const res = { label, args, timings: {}, walks: {}, streams: [] };
  out.passes = out.passes ?? [];
  out.passes.push(res);
  let s = since();
  const browser = mac ? await webkit.launch({ headless: false }) : await chromium.launch({ channel: "chrome", headless: false, args });
  res.browserVersion = browser.version();
  const page = await (await browser.newContext()).newPage();
  await page.goto(url);
  res.timings.browserMs = since() - s;
  const toContent = async () => {
    const s0 = since();
    if (mac) await navVO({ voiceOver: reader, page, applicationId: "org.webkit.Playwright" });
    else await navNVDA({ nvda: reader, page, applicationName: "Google Chrome" });
    return since() - s0;
  };
  try {
    res.timings.toContentMs = await toContent();
    log(label, "in web content");
    const walk = async (name, n, fn) => {
      await page.reload();
      await delay(500);
      const tc = await toContent();
      await reader.clearSpokenPhraseLog();
      const s1 = since();
      const focus = [];
      for (let i = 0; i < n; i++) { await fn(); await delay(300); focus.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)); }
      res.walks[name] = { toContentMs: tc, ms: since() - s1, phrases: [...(await reader.spokenPhraseLog())], focus };
      log(label, name, JSON.stringify(res.walks[name]));
    };
    await walk("headings", 3, () => reader.nextHeading());
    await walk("landmarks", 5, () => reader.nextLandmark());
    await walk("tab-reader", 4, () => reader.press("Tab"));
    await walk("tab-page", 4, () => reader.capture(() => page.keyboard.press("Tab"), { capture: true }));

    async function stream(kind) {
      await page.reload();
      await delay(500);
      await toContent();
      await page.locator("#q").focus();
      await page.locator("#q").fill("What does the trial say?");
      await delay(1500);
      let L;
      if (kind === "vo-loop") L = voLoopListener(VO_LOOP);
      else if (kind === "vo-loop-fast") L = voLoopListener(VO_LOOP_FAST);
      else if (kind === "vo-exec") L = voExecListener();
      else L = await nvdaListener();
      await delay(1500); // baseline, spoken before Enter
      const baseline = L.heard.length;
      const enterAt = since();
      await page.keyboard.press("Enter");
      const deadline = Date.now() + 60_000;
      let done = false;
      while (Date.now() < deadline) {
        if (await page.locator("#done[data-done='1']").count()) { done = true; break; }
        await delay(200);
      }
      let last = L.heard.length;
      let quietSince = Date.now();
      while (Date.now() - quietSince < 3000 && Date.now() < deadline + 10_000) {
        await delay(200);
        if (L.heard.length !== last) { last = L.heard.length; quietSince = Date.now(); }
      }
      const s3 = since();
      await reader.nextHeading();
      const headingMs = since() - s3;
      const stats = L.stop();
      const rec = { kind, done, enterAt, headingMsWhileListening: headingMs, baselineCount: baseline, heard: L.heard, other: L.other, ticks: L.ticks, stats: kind === "nvda-relay" ? L.stats() : stats };
      res.streams.push(rec);
      log(label, kind, JSON.stringify(rec));
    }
    if (mac) {
      const s4 = since(); await reader.nextHeading(); res.timings.headingMsNoListener = since() - s4;
      await stream("vo-loop");
      await stream("vo-loop-fast");
      await stream("vo-exec");
    } else {
      await stream("nvda-relay");
    }
  } finally {
    await browser.close();
  }
}

try {
  const s = since();
  await reader.start({ capture: "initial" });
  out.timings.readerStartMs = since() - s;
  log("reader started");
  if (mac) await pass("webkit", []);
  else {
    await pass("chrome", []);
    await pass("chrome-force-a11y", ["--force-renderer-accessibility"]);
  }
} catch (e) {
  out.error = String(e?.stack ?? e);
  log("ERROR", out.error);
  process.exitCode = 1;
} finally {
  try { await reader.stop(); } catch {}
  server.close();
}
const json = JSON.stringify(out, null, 1);
console.log("TRIAL-RESULT-BEGIN\n" + json + "\nTRIAL-RESULT-END");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```json\n" + json + "\n```\n");
process.exit(process.exitCode ?? 0);
