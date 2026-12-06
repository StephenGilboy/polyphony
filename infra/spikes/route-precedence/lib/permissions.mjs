// Which Cloudflare permission groups the spike's CI token gets (INFRA-0001
// CI run). Pure selection over the list from /user/tokens/permission_groups.
// Cloudflare says group names are cosmetic and IDs canonical, so each need
// lists the names it accepts, in order of preference; the bootstrap logs
// which name it used and fails loudly when a required one is gone.
//
// Usage (tests): node lib/permissions.mjs <groups.json>

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ZONE = "com.cloudflare.api.account.zone";
const ACCOUNT = "com.cloudflare.api.account";

// Each need: the scope it applies to and the names that satisfy it.
// Workers Admin is Cloudflare's current product-level role (creating and
// deleting Workers needs Admin); Workers Scripts Write is the legacy group.
export const REQUIRED = [
  { scope: ZONE, names: ["Zone Read"] },
  { scope: ZONE, names: ["DNS Write", "DNS Edit"] },
  { scope: ZONE, names: ["Workers Routes Write", "Workers Routes Edit"] },
  { scope: ACCOUNT, names: ["Workers Admin", "Workers Scripts Write", "Workers Scripts Edit"] },
];
// Reads for the inventory only; a missing one leaves "(could not read)".
export const OPTIONAL = [
  { scope: ZONE, names: ["Zone Settings Read"] },
  { scope: ZONE, names: ["Page Rules Read"] },
  { scope: ZONE, names: ["Transform Rules Read"] },
  { scope: ZONE, names: ["Dynamic URL Redirects Read"] },
  { scope: ZONE, names: ["Config Settings Read"] },
  { scope: ZONE, names: ["Origin Read"] },
];
// Never granted, whatever the lists above say: they would let wrangler or
// the API reveal the account owner's details in a public log, or mint tokens.
const NEVER = /user details|membership|api tokens|account settings/i;

export function selectGroups(available) {
  const pick = (need) => {
    for (const name of need.names) {
      const g = available.find((a) => a.name.toLowerCase() === name.toLowerCase() && (a.scopes ?? []).includes(need.scope));
      if (g && !NEVER.test(g.name)) return g;
    }
    return null;
  };
  const zone = [], account = [], warnings = [], missing = [];
  for (const [list, required] of [[REQUIRED, true], [OPTIONAL, false]]) {
    for (const need of list) {
      const g = pick(need);
      if (!g) {
        (required ? missing : warnings).push(need.names[0]);
        continue;
      }
      (need.scope === ZONE ? zone : account).push({ id: g.id, name: g.name });
    }
  }
  if (missing.length) throw new Error(missing.map((n) => `required group not found: ${n}`).join("\n"));
  return { zone, account, warnings };
}

export function describe({ zone, account, warnings }) {
  return [
    ...zone.map((g) => `zone: ${g.name} (${g.id})`),
    ...account.map((g) => `account: ${g.name} (${g.id})`),
    ...warnings.map((n) => `warning: optional group not found: ${n}`),
  ].join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    console.log(describe(selectGroups(JSON.parse(readFileSync(process.argv[2], "utf8")))));
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
