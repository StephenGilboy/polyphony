// Renders wrangler.template.jsonc for one staging host (INFRA-0005).
// Usage: node lib/render.mjs <host> <kv-id> <team-domain> <aud> <out>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { routesFor } from "./guard.mjs";

const [host, kv, team, aud, out] = process.argv.slice(2);
if (!out) { console.error("usage: render.mjs <host> <kv-id> <team-domain> <aud> <out>"); process.exit(2); }
if (!/^https:\/\/[a-z0-9.-]+$/.test(team)) { console.error("error: the team domain must be https://<team>.cloudflareaccess.com"); process.exit(2); }
const tpl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../wrangler.template.jsonc"), "utf8");
const zone = process.env.PROBE_ZONE_NAME || host.split(".").slice(-2).join(".");
const routes = JSON.stringify(routesFor(host).map((pattern) => ({ pattern, zone_name: zone })));
const text = tpl.replace('"__ROUTES__"', routes).replace("__KV_ID__", kv).replace("__TEAM_DOMAIN__", team).replace("__AUD__", aud).replace("__ORIGIN__", `https://${host}`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, text);
