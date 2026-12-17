#!/usr/bin/env node
// The production job's pre-flight (CAD-0005 PR 2), after the plan matches the
// one approved and before any apply: refuses, changing nothing, unless
//   - the production plan keeps a proxied record for the host (PR 1b's
//     module.dns; D-44, D-368), and
//   - the host's sign-in sender is onboarded for Email Sending (FU-135):
//     public DNS answers DKIM at cf-bounce._domainkey.<host> and MX at
//     cf-bounce.<host>, the records the onboarding publishes.
// DNS is read over HTTPS from a public resolver: no token, no API permission.
// Every gap is named at once. The config gaps (limit variables, server name)
// are refused earlier, at the job's start, by config.mjs's CONDITIONAL_VARS.
//
// Usage: production-preflight.mjs <production plan.json> (host from POLYPHONY_PRODUCTION_HOST)
// Exit 0 when ready, 1 on a gap, 2 on bad arguments.
import { readFileSync } from "node:fs";

export const RESOLVER = "https://cloudflare-dns.com/dns-query";
const DNS_NAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const TYPES = { MX: 15, TXT: 16 };

/** Every resource in a `tofu show -json` plan's planned values, child modules included. */
function plannedResources(plan) {
  const out = [];
  const walk = (m) => {
    if (m === null || typeof m !== "object") return;
    for (const r of Array.isArray(m.resources) ? m.resources : []) out.push(r);
    for (const c of Array.isArray(m.child_modules) ? m.child_modules : []) walk(c);
  };
  walk(plan?.planned_values?.root_module);
  return out;
}

/** Why the plan doesn't keep a proxied record for the host, or null. Pure. */
export function hostRecordProblem(plan, host) {
  const records = plannedResources(plan).filter((r) => r?.type === "cloudflare_dns_record" && r?.values?.name === host);
  if (records.length === 0) return `the production plan has no DNS record for ${host}; Polyphony's routes need a proxied one (D-44, D-368)`;
  if (!records.some((r) => r.values.proxied === true)) return `the production plan's record for ${host} is not proxied; Polyphony's routes only run behind a proxied record (D-44)`;
  return null;
}

/** A record set's answers as plain strings (TXT chunks joined, MX lower-cased), [] for none. */
export async function publicRecords(name, type, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(`${RESOLVER}?name=${encodeURIComponent(name)}&type=${type}`, { method: "GET", headers: { accept: "application/dns-json" }, redirect: "error" });
  } catch {
    return { unreadable: "the resolver could not be reached" };
  }
  if (!res.ok) return { unreadable: `the resolver answered ${res.status}` };
  const body = await res.json().catch(() => null);
  // RFC 8427-style JSON: Status 0 is NOERROR, 3 is NXDOMAIN (no such name: no records).
  if (body === null || typeof body !== "object" || ![0, 3].includes(body.Status)) return { unreadable: "the resolver's answer doesn't read" };
  const answers = (Array.isArray(body.Answer) ? body.Answer : []).filter((a) => a?.type === TYPES[type] && typeof a.data === "string");
  if (type === "TXT") return { values: answers.map((a) => [...a.data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("") || a.data) };
  return { values: answers.map((a) => a.data.toLowerCase()) };
}

/** Why the host's sign-in sender isn't onboarded for Email Sending, or null. */
export async function senderProblem(host, fetchImpl = globalThis.fetch) {
  const dkim = await publicRecords(`cf-bounce._domainkey.${host}`, "TXT", fetchImpl);
  const mx = await publicRecords(`cf-bounce.${host}`, "MX", fetchImpl);
  const unreadable = [dkim, mx].find((r) => r.unreadable !== undefined);
  if (unreadable) return `the sign-in sender's onboarding could not be checked (${unreadable.unreadable}); nothing was assumed`;
  const gaps = [];
  if (!dkim.values.some((v) => v.startsWith("v=DKIM1"))) gaps.push(`no DKIM record at cf-bounce._domainkey.${host}`);
  if (mx.values.length === 0) gaps.push(`no MX record at cf-bounce.${host}`);
  if (gaps.length === 0) return null;
  return `sign-in@${host} is not onboarded for Email Sending (${gaps.join(", ")}): run the bootstrap with --onboard-production-mail, wait for the records to appear, then run the deploy again (FU-135)`;
}

/** Every gap before production's apply, as sentences (empty when ready). */
export async function preflightFindings({ plan, host, fetchImpl = globalThis.fetch }) {
  if (typeof host !== "string" || !DNS_NAME.test(host)) return ["POLYPHONY_PRODUCTION_HOST is not a lower-case DNS name"];
  const out = [];
  const record = hostRecordProblem(plan, host);
  if (record !== null) out.push(record);
  const sender = await senderProblem(host, fetchImpl);
  if (sender !== null) out.push(sender);
  return out;
}

if (import.meta.main) {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length) {
    console.error("usage: production-preflight.mjs <production plan.json>");
    process.exit(2);
  }
  let plan;
  try {
    plan = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    console.error("production: pre-flight: the production plan JSON could not be read; nothing applied");
    process.exit(1);
  }
  const findings = await preflightFindings({ plan, host: process.env.POLYPHONY_PRODUCTION_HOST });
  if (findings.length) {
    console.error(`production: pre-flight refused (${findings.length}); nothing applied or deployed:`);
    for (const f of findings) console.error(`production:   ${f}`);
    process.exit(1);
  }
  console.log("production: pre-flight: the host's record is proxied and its sign-in sender is onboarded for Email Sending");
}
