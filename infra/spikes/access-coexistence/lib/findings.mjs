// Writes the probe run's results into FINDING.md (INFRA-0005), between the
// results markers: what Access answered at each step, and which requests
// reached the Worker with which headers and JWT kind. Inputs: run.sh's
// step file (JSON lines {step, case, path, expect, status, access_redirect},
// expect one of refused, reached, same, none, ok) and `wrangler tail
// --format json` output. Whether each step went as expected is decided here. Records hold presence only (worker/record.mjs);
// this file still drops any field it doesn't know.
//
// Usage: node lib/findings.mjs <steps.jsonl> <tail.jsonl> <FINDING.md> <date>
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { TAG } from "../worker/record.mjs";

const START = "<!-- results:start -->";
const END = "<!-- results:end -->";
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

/** The probe's records inside wrangler tail's events, fields allow-listed. */
export function recordsFromTail(text) {
  const out = [];
  for (const ev of lines(text)) {
    for (const log of ev.logs ?? []) {
      for (const m of log.message ?? []) {
        let r;
        try { r = typeof m === "string" ? JSON.parse(m) : m; } catch { continue; }
        if (r?.tag !== TAG) continue;
        const b = (x) => x === true;
        out.push({
          path: String(r.path ?? ""), method: String(r.method ?? ""), step: Number.isInteger(r.step) ? r.step : null,
          jwt: { present: b(r.jwt?.present), verified: b(r.jwt?.verified), reason: String(r.jwt?.reason ?? ""), kind: r.jwt?.kind === "service_token" || r.jwt?.kind === "identity" ? r.jwt.kind : "none" },
          cn: r.common_name_equals_client_id === true ? "yes" : r.common_name_equals_client_id === false ? "no" : "n/a",
          headers: { id: b(r.headers?.cf_access_client_id), secret: b(r.headers?.cf_access_client_secret), authorization: b(r.headers?.authorization), cookie: b(r.headers?.cf_authorization_cookie) },
        });
      }
    }
  }
  return out;
}

/** Did a step go as expected? Access refusals are 401/403, or a redirect to the team's login. */
export function judge(s, records) {
  const reached = records.filter((r) => r.step === s.step && r.path === s.path);
  const status = Number(s.status);
  switch (s.expect) {
    case "refused": return (status === 401 || status === 403 || (status === 302 && s.access_redirect === true)) && reached.length === 0;
    case "reached": return reached.length > 0 && reached.every((r) => r.jwt.verified);
    case "same": return s.status === s.baseline;
    case "none": return !(status >= 200 && status < 300) && reached.length === 0;
    case "ok": return status === 0;
    default: return false;
  }
}

export function render(steps, records, date) {
  const yn = (x) => (x ? "yes" : "no");
  const md = [`Run on ${date}.`, "", "| Step | Case | Expected | Got | Pass |", "| --- | --- | --- | --- | --- |"];
  for (const s of steps) md.push(`| ${s.step} | ${String(s.case).replace(/\|/g, "/")} | ${s.expect} | ${s.status}${s.expect === "same" ? ` (without the token: ${s.baseline})` : ""} | ${judge(s, records) ? "yes" : "**no**"} |`);
  md.push("", "Requests that reached the probe Worker:", "", "| Method | Path | JWT | Verified | Kind | common_name = client id | Client id header | Secret header | Authorization | CF_Authorization cookie |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of records) md.push(`| ${r.method} | \`${r.path}\` | ${yn(r.jwt.present)} | ${yn(r.jwt.verified)}${r.jwt.verified ? "" : ` (${r.jwt.reason})`} | ${r.jwt.kind} | ${r.cn} | ${yn(r.headers.id)} | ${yn(r.headers.secret)} | ${yn(r.headers.authorization)} | ${yn(r.headers.cookie)} |`);
  if (!records.length) md.push("| none | | | | | | | | | |");
  return md.join("\n");
}

export function splice(finding, body) {
  const a = finding.indexOf(START);
  const b = finding.indexOf(END);
  if (a < 0 || b < a) throw new Error("FINDING.md has no results markers");
  return `${finding.slice(0, a + START.length)}\n${body}\n${finding.slice(b)}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [stepsFile, tailFile, finding, date] = process.argv.slice(2);
  const steps = lines(readFileSync(stepsFile, "utf8")).map((s) => ({ step: Number(s.step), case: String(s.case ?? ""), path: String(s.path ?? ""), expect: String(s.expect ?? ""), status: String(s.status ?? ""), baseline: String(s.baseline ?? ""), access_redirect: s.access_redirect === true }));
  const records = recordsFromTail(readFileSync(tailFile, "utf8"));
  writeFileSync(finding, splice(readFileSync(finding, "utf8"), render(steps, records, date)));
  const failed = steps.filter((s) => !judge(s, records)).length;
  console.log(`findings: ${steps.length} step check(s), ${failed} not as expected; ${records.length} request(s) reached the Worker; written to ${finding}`);
  if (failed) process.exit(1);
}
