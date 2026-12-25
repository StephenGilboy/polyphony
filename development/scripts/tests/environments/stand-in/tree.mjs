// PLAT-0025: a scratch tree of the Workers that hold private settings, with
// their real configs and one-line sources, and the deploy config a job holds,
// so the real guard runs the pinned Wrangler over them. Every value is made up.
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { CALLABLE_CODES } from "../../../../../edge/workers/overture/src/domain/chat/models.ts";
import { FUGUE_OWN } from "../unit/fugue-fixture.mjs";
import { backupEnv, drawKeys } from "../unit/backup-fixture.mjs";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
export const GUARD = join(REPO, "development/scripts/environments/wrangler.mjs");
/** The Workers a private setting goes into, with the classes their stub sources must export. */
export const WORKERS = { cadence: ["MotifRegistry"], fermata: [], "motif-fugue": [], overture: ["ChatGuard"] };

const STUB = (classes) => ["export default { fetch() { return new Response(); } };", ...classes.map((c) => `export class ${c} {}`)].join("\n");

/** A scratch tree under target/, removed by the caller: { root, dir(component), break(component), remove() }. */
export function scratchTree() {
  mkdirSync(join(REPO, "target"), { recursive: true });
  const root = mkdtempSync(join(REPO, "target/guard-output-"));
  const edge = join(root, "edge");
  mkdirSync(edge);
  const dir = (c) => join(edge, "workers", c);
  const source = (c, text) => writeFileSync(join(dir(c), "src/index.js"), text);
  for (const [c, classes] of Object.entries(WORKERS)) {
    mkdirSync(join(dir(c), "src"), { recursive: true });
    const config = readJsonc(readFileSync(join(REPO, "edge/workers", c, "wrangler.jsonc"), "utf8")).value;
    writeFileSync(join(dir(c), "wrangler.jsonc"), JSON.stringify({ ...config, main: "src/index.js" }, null, 2));
    source(c, STUB(classes));
    if (config.assets) {
      mkdirSync(join(dir(c), config.assets.directory), { recursive: true });
      writeFileSync(join(dir(c), config.assets.directory, "a.txt"), "a\n");
    }
  }
  return { root, dir, source, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** Two sets of made-up private settings that share no number and no word of the Owner's text, by variable. */
export function privateSettings(set) {
  const n = (a, b) => (set === "a" ? a : b);
  const fugue = structuredClone(FUGUE_OWN);
  fugue.notes.note_max_chars = n(277, 283);
  fugue.frame.about = n("Marked words of the first set.", "Other words, second set.");
  return {
    POLYPHONY_CADENCE_GRANT_LIMIT: JSON.stringify({ limit: n(7351, 8467), period: 10 }),
    POLYPHONY_CADENCE_PAGE_LIMIT: JSON.stringify({ limit: n(7457, 8543), period: 60 }),
    POLYPHONY_CADENCE_HEALTH_POLICY: JSON.stringify({ open_after_failures: n(3, 4), close_after_successes: 2, probe_timeout_ms: n(7369, 8501), slow_probe_ms: n(1373, 1481), isolate_open_after: n(3, 4), isolate_cool_down_secs: n(31, 37), snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 }),
    POLYPHONY_FERMATA_SIGN_IN_LIMITS: JSON.stringify({ per_email: { count: n(5, 6), window_seconds: n(7393, 8513) }, per_network: { limit: n(7411, 8521), period: 60 } }),
    POLYPHONY_FERMATA_OAUTH_LIMIT: JSON.stringify({ limit: n(7417, 8527), period: 60 }),
    POLYPHONY_FERMATA_LIFETIMES: JSON.stringify({ sign_in_link: n(733, 853), access_token: n(1933, 1951), grant_visitor: n(864011, 864013), grant_owner: n(432011, 432013) }),
    POLYPHONY_OVERTURE_CHAT: JSON.stringify({ session_seconds: n(1877, 1879), limits: { message_chars: n(2003, 2011), history_turns: 12, history_chars: n(12007, 12011), tool_result_chars: n(4007, 4013), tool_calls: 3, output_tokens: n(1009, 1013) }, caps: Object.fromEntries(CALLABLE_CODES.map((c, i) => [c, { requests: n(211, 311) + i, tokens: n(60101, 70101) + i }])), per_network: { limit: n(7433, 8537), period: 60 }, per_session: { limit: n(7451, 8539), period: 60 } }),
    POLYPHONY_FUGUE_CONFIG: JSON.stringify(fugue),
  };
}

/** What must never show: each number of four digits or more in the settings, and the Owner's marked words. */
export const marks = (settings) => [...new Set([...Object.values(settings).join(" ").matchAll(/\d{4,}/g)].map((m) => m[0]))].concat(JSON.parse(settings.POLYPHONY_FUGUE_CONFIG).frame.about);
/** The marks a text shows, a number only when it stands whole. */
export const shown = (text, settings) => marks(settings).filter((m) => new RegExp(`(?<!\\d)${m}(?!\\d)`).test(text));

/**
 * What `draw` makes, drawn again while it shows a mark of either set. A key is
 * random text, so about one draw in a hundred holds a marked number by chance, and a
 * test would take the key for a leaked setting (FU-1009).
 */
export function drawUnmarked(draw) {
  for (;;) {
    const drawn = draw();
    const text = JSON.stringify(drawn);
    if (["a", "b"].every((set) => shown(text, privateSettings(set)).length === 0)) return drawn;
  }
}

const D1 = "11111111-2222-4333-8444-555555555555";
const KV = "0123456789abcdef0123456789abcdef";

/** The rest of the deploy config, staging's. */
export const DEPLOY_ENV = {
  ...drawUnmarked(() => backupEnv(drawKeys())),
  POLYPHONY_STAGING_HOST: "staging.owner-fixture.net",
  POLYPHONY_STAGING_ZONE: "owner-fixture.net",
  POLYPHONY_PRODUCTION_HOST: "owner-fixture.net",
  POLYPHONY_PRODUCTION_ZONE: "owner-fixture.net",
  POLYPHONY_OWNER_DISPLAY_NAME: "Robin Fixture",
  POLYPHONY_SITE_NAME: "Fixture Site",
  POLYPHONY_OWNER_EMAIL: "owner@owner-fixture.net",
  POLYPHONY_OWNER_SUBJECT_ID: `${"FixtureOwnerSubject".padEnd(42, "_")}A`,
  POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@owner-fixture.net",
  POLYPHONY_LICENCE_HOLDER: "Robin Fixture",
  POLYPHONY_CONTENT_LICENCE: "CC BY-NC-SA 4.0",
  POLYPHONY_LICENCE_REQUEST_POINTER: "Ask your agent to get in touch; reason: licence request.",
  POLYPHONY_ACCESS_TEAM_DOMAIN: "https://owner-fixture.cloudflareaccess.com",
  POLYPHONY_ACCESS_AUD: "a".repeat(64),
  POLYPHONY_ACCESS_CI_CLIENT_ID: `${"b".repeat(32)}.access`,
  POLYPHONY_MAIL_CAPTURE_ADDRESS: "capture@staging.owner-fixture.net",
  POLYPHONY_MCP_SERVER_NAME: "fixture-server",
  POLYPHONY_LIVE_COMPONENTS: JSON.stringify(["fermata", "cadence", "overture", "motif-fugue"]),
  POLYPHONY_TONIC_FRAME: JSON.stringify({ owner: "Robin Fixture", about: "Tonic answers questions about Robin Fixture's published work.", source: "https://forge.example.org/robin/polyphony" }),
  POLYPHONY_OVERTURE_SITE: JSON.stringify({ description: "A fixture site for the deploy's tests.", examples: ["What does Robin build?"], jurisdiction: "Fixture County", contact: "https://contact.example.net/robin", links: [{ label: "Code", href: "https://code.example.net/robin" }], hsts: "on" }),
  POLYPHONY_STORAGE_IDS: JSON.stringify({ d1: { fermata: D1, fugue: D1 }, kv: { fermata: KV, overture: KV } }),
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  CLOUDFLARE_API_TOKEN: "stand-in",
};

/** Runs a command to its end, stdin given or empty: { status, out } with both streams in one text. */
export function runTo(command, args, { env, cwd, input = "" }) {
  return new Promise((done, failed) => {
    const child = spawn(command, args, { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", failed);
    child.on("close", (status) => done({ status, out }));
    child.stdin.end(input);
  });
}

/** What this machine itself brings to a job's environment, by variable. */
const machineEnv = () => Object.fromEntries(["PATH", "HOME", "TMPDIR"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

/**
 * A recorded environment with the machine's own text replaced by its variable's
 * name. A folder here can have a marked number in its name, and a test would take
 * it for a leaked setting (FU-1019). Only that exact text goes: anything else in
 * those variables, and every other variable, stays to be searched.
 */
function withoutMachine(env, brought) {
  const out = { ...env };
  for (const [k, text] of Object.entries(brought)) if (k in out) out[k] = out[k].replace(text, () => `<this machine's ${k}>`);
  return out;
}

/** The process environment a job gives: the machine's paths, the deploy config and the settings, and no proxy or Wrangler setting of this machine's. */
export function jobEnv(settings, api, extra = {}) {
  return { ...machineEnv(), CI: "true", WRANGLER_SEND_METRICS: "false", ...DEPLOY_ENV, ...settings, ...(api ? { CLOUDFLARE_API_BASE_URL: api.url } : {}), ...extra };
}

function pnpmIn(root, name, script) {
  const bin = join(root, name);
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "pnpm"), `#!${process.execPath}\nconst argv = process.argv.slice(2);\n${script}\n`);
  chmodSync(join(bin, "pnpm"), 0o755);
  return `${bin}${delimiter}${process.env.PATH}`;
}

/** A PATH whose `pnpm exec wrangler` is the repo's pinned Wrangler, run directly: pnpm itself would install into a scratch tree first. */
export function pinnedWrangler(root) {
  return pnpmIn(root, "pinned-bin", `process.exit(require("child_process").spawnSync(process.execPath, [${JSON.stringify(join(REPO, "edge/node_modules/wrangler/bin/wrangler.js"))}, ...argv.slice(2)], { stdio: "inherit" }).status ?? 1);`);
}

/** A PATH whose pnpm records each call's arguments, config and environment (without the machine's own text), then runs `script` (`argv` in scope): { path, calls(), clear() }. */
export function fakePnpm(root, script = "") {
  const log = join(root, "calls.jsonl");
  const clear = () => writeFileSync(log, "");
  clear();
  const path = pnpmIn(root, "fake-bin", `const fs = require("fs");\nconst config = fs.readFileSync(argv[argv.indexOf("--config") + 1], "utf8");\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv, config, env: process.env }) + "\\n");\n${script}`);
  return { path, calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((c) => ({ ...c, env: withoutMachine(c.env, { ...machineEnv(), PATH: path }) })), clear };
}
