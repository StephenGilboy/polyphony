// Overture's site config (FU-480, D-104, D-262): the check the deploy and the
// guard run on POLYPHONY_OVERTURE_SITE before it reaches Overture's vars. The
// variable is one JSON object per environment holding the Owner's copy and
// links; each member fills one placeholder. The values are judged by
// Overture's own parseSiteConfig (pure), so the deploy and Overture can't
// disagree. A problem names the variable and the member, never the value.
// Loaded only if the repo has Overture: a copy without edge/workers/ (the
// deploy suite's "no Workers" run) still loads the deploy's libraries.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const overtureConfig = await import("../../../../edge/workers/overture/src/domain/config.ts").catch(() => null);
const overtureChat = await import("../../../../edge/workers/overture/src/domain/chat/config.ts").catch(() => null);
const overtureNumbers = await import("../../../../edge/workers/overture/src/domain/compose/numbers.ts").catch(() => null);
const overtureLimits = await import("../../../../edge/workers/overture/src/domain/chat/limits.ts").catch(() => null);

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));

export const OVERTURE_SITE_VAR = "POLYPHONY_OVERTURE_SITE";

/** Each member of POLYPHONY_OVERTURE_SITE: the placeholder it fills and Overture's key for it. */
export const OVERTURE_SITE_MEMBERS = Object.freeze({
  description: { placeholder: "{{site-description}}", key: "SITE_DESCRIPTION", required: true },
  examples: { placeholder: "{{agent-examples}}", key: "AGENT_EXAMPLES", required: true },
  jurisdiction: { placeholder: "{{owner-jurisdiction}}", key: "OWNER_JURISDICTION", required: true },
  contact: { placeholder: "{{contact-href}}", key: "CONTACT_HREF", required: true },
  links: { placeholder: "{{site-links}}", key: "SITE_LINKS", required: false },
  hsts: { placeholder: "{{hsts}}", key: "HSTS", required: false },
  showcase: { placeholder: "{{showcase}}", key: "SHOWCASE", required: false },
});

export const OVERTURE_SITE_PLACEHOLDERS = Object.freeze(Object.values(OVERTURE_SITE_MEMBERS).map((m) => m.placeholder));

// Values for the keys this variable doesn't carry, so parseSiteConfig judges ours alone.
const OTHERS = {
  MCP_URL: "https://site.invalid/mcp",
  SITE_NAME: "Site",
  OWNER_DISPLAY_NAME: "Owner",
  LIVE_COMPONENTS: '["cadence"]',
  FERMATA_LIFETIMES: '{"access_token":1,"grant_owner":1,"grant_visitor":1,"sign_in_link":1}',
  CONTENT_LICENCE: "Licence",
  LICENCE_HOLDER: "Holder",
};

// FU-753 PR 2: a showcase fact may name a count instead of a value, and the
// deploy fills the value from the commit it deploys, so the numbers on the
// Home page never go stale and nobody types them.
/** The counts a showcase fact can name: what each one counts in the deployed commit. */
export const SHOWCASE_COUNTS = Object.freeze({
  "pull-requests": "the pull requests merged into the deployed commit's history (squash merges, subject ending (#n))",
  "rust-tests": "the #[test] functions in the Rust crates",
  "decisions": "the numbered decision files in requirements/decisions/",
});

function rustFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "target" || e.name.startsWith(".")) return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? rustFiles(p) : e.name.endsWith(".rs") ? [p] : [];
  });
}

/** What git needs and no more: a deploy job's environment also holds its secrets (OPS-0005). */
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([n]) => n === "PATH" || n === "HOME" || n.startsWith("GIT_")));

/** The counts in the repository at `root`: { ok, counts } or { ok: false, reason }. Refuses a shallow clone, where the history is cut. */
export function repoCounts(root = REPO) {
  try {
    if (execFileSync("git", ["-C", root, "rev-parse", "--is-shallow-repository"], { encoding: "utf8", env: gitEnv() }).trim() !== "false") {
      return { ok: false, reason: "counting pull requests needs the whole history, and this clone is shallow (check out with fetch-depth: 0)" };
    }
    const subjects = execFileSync("git", ["-C", root, "log", "--format=%s", "HEAD"], { encoding: "utf8", env: gitEnv(), maxBuffer: 64 * 1024 * 1024 }).split("\n");
    const tests = rustFiles(join(root, "crates")).reduce((n, f) => n + (readFileSync(f, "utf8").match(/#\[test\]/g) ?? []).length, 0);
    const decisions = readdirSync(join(root, "requirements/decisions")).filter((f) => /^D-\d+.*\.md$/.test(f)).length;
    return { ok: true, counts: { "pull-requests": subjects.filter((x) => /\(#\d+\)$/.test(x)).length, "rust-tests": tests, decisions } };
  } catch {
    return { ok: false, reason: "the repository's counts can't be read here" };
  }
}

const formatCount = (n) => new Intl.NumberFormat("en-US").format(n);

/** The showcase with each counted fact's value filled: { ok, showcase } or { ok: false, reason }. Counts are read once, only if a fact names one. */
function fillCounts(showcase, counts) {
  const facts = showcase?.facts;
  if (!Array.isArray(facts) || !facts.some((f) => f !== null && typeof f === "object" && "count" in f)) return { ok: true, showcase };
  let read;
  const filled = [];
  for (const f of facts) {
    if (f === null || typeof f !== "object" || !("count" in f)) {
      filled.push(f);
      continue;
    }
    const keys = Object.keys(f).sort();
    if (keys.length !== 2 || keys[0] !== "count" || keys[1] !== "label") return { ok: false, reason: `${OVERTURE_SITE_VAR}.showcase.facts: a counted fact has exactly a count and a label` };
    if (typeof f.count !== "string" || !Object.hasOwn(SHOWCASE_COUNTS, f.count)) return { ok: false, reason: `${OVERTURE_SITE_VAR}.showcase.facts names a count the deploy doesn't know; it knows ${Object.keys(SHOWCASE_COUNTS).join(", ")}` };
    read ??= counts();
    if (!read.ok) return { ok: false, reason: `${OVERTURE_SITE_VAR}.showcase.facts: ${read.reason}` };
    filled.push({ value: formatCount(read.counts[f.count]), label: f.label });
  }
  return { ok: true, showcase: { ...showcase, facts: filled } };
}

/** Overture's var value for each member: text as given, lists and objects as JSON; optional members left out are defaults ([] links, HSTS on, no showcase). */
function varsOf(site) {
  const out = {};
  for (const [member, { key }] of Object.entries(OVERTURE_SITE_MEMBERS)) {
    const v = site[member];
    if (v === undefined) continue;
    out[key] = typeof v === "string" ? v : JSON.stringify(v);
  }
  if (out.SITE_LINKS === undefined) out.SITE_LINKS = "[]";
  if (out.HSTS === undefined) out.HSTS = "on";
  if (out.SHOWCASE === undefined) out.SHOWCASE = "";
  return out;
}

/** POLYPHONY_OVERTURE_SITE read and judged: { ok, vars } (Overture key -> var value) or { ok: false, reason }. Never echoes a value. `counts` reads the repository's counts (tests pass their own). */
export function readOvertureSite(raw, counts = repoCounts) {
  if (typeof raw !== "string" || raw === "") return { ok: false, reason: `${OVERTURE_SITE_VAR} is not set` };
  let v;
  try {
    v = raw.isWellFormed() ? JSON.parse(raw) : undefined;
  } catch {
    v = undefined;
  }
  const members = Object.keys(OVERTURE_SITE_MEMBERS);
  if (v === null || typeof v !== "object" || Array.isArray(v)) return { ok: false, reason: `${OVERTURE_SITE_VAR} must be a JSON object of ${members.join(", ")}` };
  const unknown = Object.keys(v).filter((k) => !members.includes(k));
  if (unknown.length) return { ok: false, reason: `${OVERTURE_SITE_VAR} has members Overture doesn't read: ${unknown.join(", ")}` };
  const missing = members.filter((m) => OVERTURE_SITE_MEMBERS[m].required && v[m] === undefined);
  if (missing.length) return { ok: false, reason: `${OVERTURE_SITE_VAR} is missing: ${missing.join(", ")}` };
  for (const m of ["description", "jurisdiction", "contact", "hsts"]) {
    if (v[m] !== undefined && typeof v[m] !== "string") return { ok: false, reason: `${OVERTURE_SITE_VAR}.${m} must be a string` };
  }
  for (const m of ["examples", "links"]) {
    if (v[m] !== undefined && !Array.isArray(v[m])) return { ok: false, reason: `${OVERTURE_SITE_VAR}.${m} must be a list` };
  }
  if (v.showcase !== undefined && (v.showcase === null || typeof v.showcase !== "object" || Array.isArray(v.showcase))) return { ok: false, reason: `${OVERTURE_SITE_VAR}.showcase must be an object` };
  const showcase = fillCounts(v.showcase, counts);
  if (!showcase.ok) return showcase;
  const vars = varsOf({ ...v, ...(v.showcase === undefined ? {} : { showcase: showcase.showcase }) });
  if (overtureConfig === null) return { ok: false, reason: `${OVERTURE_SITE_VAR} can't be checked: Overture isn't in this repo` };
  const parsed = overtureConfig.parseSiteConfig({ ...OTHERS, ...vars });
  if (!parsed.ok) {
    const byKey = Object.fromEntries(Object.entries(OVERTURE_SITE_MEMBERS).map(([m, { key }]) => [key, m]));
    const ours = parsed.keys.map((k) => byKey[k]).filter((m) => m !== undefined);
    return { ok: false, reason: `${OVERTURE_SITE_VAR}: Overture refuses ${ours.length ? ours.join(", ") : "it"}` };
  }
  return { ok: true, vars };
}

/** What is wrong with POLYPHONY_OVERTURE_SITE, or null. */
export function overtureSiteProblem(raw, counts = repoCounts) {
  const r = readOvertureSite(raw, counts);
  return r.ok ? null : r.reason;
}

/** The var a placeholder fills, from a read site, or undefined for a placeholder that isn't Overture's. */
export function overtureSiteValue(vars, placeholder) {
  const member = Object.values(OVERTURE_SITE_MEMBERS).find((m) => m.placeholder === placeholder);
  return member === undefined ? undefined : vars[member.key];
}

// OVT-0011: the three numbers site.numbers shows on a composed page. No
// variable to set: the deploy counts them from the commit it deploys.
export const SITE_NUMBERS_PLACEHOLDER = "{{site-numbers}}";

/** Overture's SITE_NUMBERS var, from the repository's counts: { ok, value } or { ok: false, reason }. */
export function siteNumbers(counts = repoCounts) {
  const read = counts();
  if (!read.ok) return { ok: false, reason: read.reason };
  const value = JSON.stringify(read.counts);
  if (overtureNumbers?.parseNumbers(value).kind !== "ok") return { ok: false, reason: "Overture refuses the repository's counts (each must be above 0)" };
  return { ok: true, value };
}

// OVT-0007: the public chat's deploy config. POLYPHONY_OVERTURE_CHAT is one
// JSON object per environment: the session's length, the limits and each
// callable model's daily cap (judged by Overture's own SESSION_SECONDS,
// parseLimits and parseCaps, so the deploy and Overture can't disagree), and
// the numbers of its two Rate Limiting bindings. The deploy fills Overture's
// CHAT var ({{overture-chat}}) with the first three plus the environment's
// Turnstile sitekey, and the bindings' numbers by RATELIMIT_FILLS. A problem
// names the variable and the member, never a value.
export const OVERTURE_CHAT_VAR = "POLYPHONY_OVERTURE_CHAT";
export const OVERTURE_CHAT_PLACEHOLDER = "{{overture-chat}}";
/** The Rate Limiting bindings' placeholders: CHAT_IP_LIMIT takes per_network, CHAT_SESSION_LIMIT per_session. */
export const OVERTURE_CHAT_LIMIT_PLACEHOLDERS = Object.freeze({ per_network: "{{overture-chat-network-limit}}", per_session: "{{overture-chat-session-limit}}" });
export const OVERTURE_CHAT_PLACEHOLDERS = Object.freeze([OVERTURE_CHAT_PLACEHOLDER, ...Object.values(OVERTURE_CHAT_LIMIT_PLACEHOLDERS)]);
const CHAT_MEMBERS = ["session_seconds", "limits", "caps", "per_network", "per_session"];
// The Rate Limiting binding's periods (developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), as RATE_LIMIT_PERIODS.
const PERIODS = [10, 60];

function rateLimitShape(v) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  return keys.length === 2 && keys[0] === "limit" && keys[1] === "period" && Number.isSafeInteger(v.limit) && v.limit > 0 && PERIODS.includes(v.period);
}

/** POLYPHONY_OVERTURE_CHAT read and judged: { ok, value: { chat, per_network, per_session } } or { ok: false, reason, reasons } with every gap. Never echoes a value. */
export function readOvertureChat(raw) {
  const fail = (reasons) => ({ ok: false, reason: reasons.join("; "), reasons });
  if (typeof raw !== "string" || raw === "") return fail([`${OVERTURE_CHAT_VAR} is not set`]);
  let v;
  try {
    v = raw.isWellFormed() ? JSON.parse(raw) : undefined;
  } catch {
    v = undefined;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return fail([`${OVERTURE_CHAT_VAR} must be a JSON object of ${CHAT_MEMBERS.join(", ")}`]);
  if (overtureChat === null || overtureLimits === null) return fail([`${OVERTURE_CHAT_VAR} can't be checked: Overture isn't in this repo`]);
  const reasons = [];
  const unknown = Object.keys(v).filter((k) => !CHAT_MEMBERS.includes(k));
  if (unknown.length) reasons.push(`${OVERTURE_CHAT_VAR} has members Overture doesn't read: ${unknown.join(", ")}`);
  const missing = CHAT_MEMBERS.filter((m) => v[m] === undefined);
  if (missing.length) reasons.push(`${OVERTURE_CHAT_VAR} is missing: ${missing.join(", ")}`);
  const { min, max } = overtureChat.SESSION_SECONDS;
  const s = v.session_seconds;
  if (s !== undefined && !(Number.isSafeInteger(s) && s >= min && s <= max)) reasons.push(`${OVERTURE_CHAT_VAR}.session_seconds must be a whole number of seconds from ${min} to ${max}`);
  if (v.limits !== undefined && overtureLimits.parseLimits(v.limits) === null) reasons.push(`${OVERTURE_CHAT_VAR}.limits: Overture refuses it (every limit, each in its range: edge/workers/overture/src/domain/chat/limits.ts)`);
  if (v.caps !== undefined && overtureLimits.parseCaps(v.caps) === null) reasons.push(`${OVERTURE_CHAT_VAR}.caps: Overture refuses it (exactly the callable models, each with requests and tokens in range)`);
  for (const m of ["per_network", "per_session"]) {
    if (v[m] !== undefined && !rateLimitShape(v[m])) reasons.push(`${OVERTURE_CHAT_VAR}.${m} must be exactly limit (a positive whole number) and period (10 or 60)`);
  }
  if (reasons.length) return fail(reasons);
  return { ok: true, value: { chat: { session_seconds: s, limits: v.limits, caps: v.caps }, per_network: v.per_network, per_session: v.per_session } };
}

/** What is wrong with POLYPHONY_OVERTURE_CHAT (every gap, joined), or null. */
export function overtureChatProblem(raw) {
  const r = readOvertureChat(raw);
  return r.ok ? null : r.reason;
}

/** Overture's CHAT var: the read chat config with the environment's Turnstile sitekey. */
export function overtureChatVar(chat, sitekey) {
  return JSON.stringify({ turnstile_sitekey: sitekey, ...chat });
}
