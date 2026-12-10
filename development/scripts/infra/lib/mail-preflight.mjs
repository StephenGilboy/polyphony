#!/usr/bin/env node
// The read-only pre-flight before switching staging's mail capture on
// (INFRA-0007, FU-536; AGENTS.md, Habits: pre-flight before any human step).
// It changes nothing anywhere. It reads the apex's MX and SPF from public DNS
// and the committed deploy token spec, and prints every gap in one list, so
// the Owner meets all of them at once rather than one run at a time.
//
//   node development/scripts/infra/lib/mail-preflight.mjs --apex <zone> --host <staging host> --save <file>
//     before: checks, then keeps the apex's MX and SPF in <file>
//   node development/scripts/infra/lib/mail-preflight.mjs --apex <zone> --host <staging host> --before <file>
//     after the bootstrap: the same checks, and any change on the apex stops the chain
//
// Exit 0 when there is no gap, 1 when there is one, 2 on bad arguments.
import { promises as dns } from "node:dns";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tokenSpecs } from "../../bootstrap/lib/bootstrap.mjs";

const CLOUDFLARE_MX = /^route[0-9]+\.mx\.cloudflare\.net$/i;
const CLOUDFLARE_SPF = "include:_spf.mx.cloudflare.net";
const DNS_NAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The apex's mail records as public DNS answers them, sorted so two reads compare. */
export async function readApex(apex, resolver = dns) {
  const settle = async (f) => {
    try {
      return await f();
    } catch (e) {
      if (e?.code === "ENODATA" || e?.code === "ENOTFOUND") return [];
      throw e;
    }
  };
  const mx = (await settle(() => resolver.resolveMx(apex))).map((r) => `${r.priority} ${String(r.exchange).toLowerCase()}`).sort();
  const spf = (await settle(() => resolver.resolveTxt(apex))).map((parts) => parts.join("")).filter((t) => t.startsWith("v=spf1")).sort();
  return { mx, spf };
}

/** Every gap before the switch-on, as plain sentences (empty when ready). Pure. */
export function preflightFindings({ apex, host, records, permissions }) {
  const out = [];
  if (!DNS_NAME.test(apex ?? "")) out.push("--apex must be the zone's apex name");
  if (!DNS_NAME.test(host ?? "") || (DNS_NAME.test(apex ?? "") && !host.endsWith(`.${apex}`))) out.push("--host must be staging's host, a name under the apex");
  if (out.length) return out;
  if (records.mx.length === 0 || !records.mx.every((r) => CLOUDFLARE_MX.test(r.split(" ")[1] ?? ""))) {
    out.push("the apex's MX records are not all Cloudflare's: Email Routing is not on for the apex yet (FU-135)");
  }
  if (records.spf.length !== 1) out.push(`the apex has ${records.spf.length} SPF records; it needs exactly one`);
  else if (!records.spf[0].split(/\s+/).includes(CLOUDFLARE_SPF)) out.push(`the apex's SPF record does not include ${CLOUDFLARE_SPF} (FU-135)`);
  if (!permissions.some((p) => p.name === "Email Routing Rules Write" && p.scope === "zone")) {
    out.push("staging's deploy token spec lacks Email Routing Rules Write: OpenTofu could not make the rule");
  }
  return out;
}

/** What changed on the apex between two reads, as sentences (empty when nothing did). Pure. */
export function apexChanges(before, after) {
  const out = [];
  for (const kind of ["mx", "spf"]) {
    const was = JSON.stringify(before?.[kind] ?? null);
    const now = JSON.stringify(after[kind]);
    if (was !== now) out.push(`the apex's ${kind.toUpperCase()} changed: was ${was}, now ${now}`);
  }
  return out;
}

export async function main(argv, { resolver = dns, log = console.log, error = console.error, readFile = readFileSync, writeFile = writeFileSync } = {}) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const apex = arg("--apex");
  const host = arg("--host");
  const save = arg("--save");
  const before = arg("--before");
  if ((save === undefined) === (before === undefined)) {
    error("mail-preflight: give exactly one of --save <file> (before) or --before <file> (after)");
    return 2;
  }
  const args = preflightFindings({ apex, host, records: { mx: [], spf: [] }, permissions: [{ name: "Email Routing Rules Write", scope: "zone" }] }).filter((f) => f.startsWith("--"));
  if (args.length) {
    for (const f of args) error(`mail-preflight: ${f}`);
    return 2;
  }
  const records = await readApex(apex, resolver);
  const gaps = preflightFindings({ apex, host, records, permissions: tokenSpecs()["polyphony-deploy-staging"].permissions });
  if (before !== undefined) gaps.push(...apexChanges(JSON.parse(readFile(before, "utf8")), records).map((c) => `${c}: stop, put it back, and tell the build thread`));
  log(`mail-preflight: apex MX ${JSON.stringify(records.mx)}, SPF ${JSON.stringify(records.spf)}`);
  log("mail-preflight: Workers Paid is on (decided Dec 10); sending to any address needs it");
  if (gaps.length) {
    error(`mail-preflight: ${gaps.length} gap(s), nothing was changed:`);
    for (const g of gaps) error(`  - ${g}`);
    return 1;
  }
  if (save !== undefined) {
    writeFile(save, `${JSON.stringify(records)}\n`);
    log(`mail-preflight: ready; the apex's records are kept in ${save} for the after check`);
  } else log("mail-preflight: ready; the apex is unchanged");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
