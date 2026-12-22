// Repertoire's Library config on its way to the deploy (REP-0007 PR 1):
// what the deploy and repertoire-config-set.sh run on
// POLYPHONY_REPERTOIRE_CONFIG before it becomes Repertoire's
// REPERTOIRE_CONFIG Worker secret.
//
// The Library config holds the Owner's private terms (D-347: words the
// shareable net refuses, never committed), and the repo and its Actions logs
// are public. So it is a GitHub environment *secret*, never a variable, and
// reaches the Worker as a secret, never a var (vars are plaintext in Wrangler
// and the dashboard). GitHub redacts a secret only by exact match of the
// whole value, so a term printed alone would show: every private term is
// registered with ::add-mask:: before anything prints (repertoireMasks,
// called by the job's first step), and every problem here names a member
// and a rule only, never a value.
//
// The secret holds what only the Owner can say; one member is composed from a
// variable the deploy already holds, so one value never has two spellings:
//   content_licence   POLYPHONY_CONTENT_LICENCE (D-119)
// The whole is judged by Repertoire's own config loader
// (@polyphony/repertoire's checkConfig, the core's check_config and the
// synthetic marker against the environment), so the deploy and Repertoire
// can't disagree. The loader is WASM, built by the gate's edge-wasm step
// (deploy/setup.sh --workers builds it in every job that deploys Workers);
// without it, the check says so and refuses.
import { readFileSync } from "node:fs";

const repertoire = await import("../../../../edge/packages/repertoire/src/node.ts").catch(() => null);

export const REPERTOIRE_CONFIG_VAR = "POLYPHONY_REPERTOIRE_CONFIG";

/** The composed sources: the key the caller passes, and the variable it comes from. */
export const REPERTOIRE_SOURCES = Object.freeze({ contentLicence: "POLYPHONY_CONTENT_LICENCE" });

/** The environments whose Library config is wired: staging's (REP-0007) and production's (REP-0010, D-400). */
export const REPERTOIRE_CONFIG_ENVIRONMENTS = Object.freeze(["staging", "production"]);

/** Staging's seed Library config (synthetic, committed): its Themes and Source labels must be in staging's own config. */
export const STAGING_SEED_CONFIG = new URL("../../../live/repertoire/staging-seed/config.json", import.meta.url);

/** The Themes and Source labels staging's seed uses, for readRepertoireConfig's `required`. */
export function stagingSeedVocabulary(file = STAGING_SEED_CONFIG) {
  const v = JSON.parse(readFileSync(file, "utf8"));
  return { themes: [...v.themes], source_labels: [...v.source_labels] };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const set = (v) => typeof v === "string" && v !== "";

function parseJson(text) {
  try {
    return text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/** The composed sources read from a process environment (the deploy's job). */
export function repertoireSourcesFrom(env) {
  return Object.fromEntries(Object.entries(REPERTOIRE_SOURCES).map(([k, name]) => [k, env?.[name]]));
}

/**
 * The values to register with ::add-mask:: for a raw Library config: each
 * private term (and each line of a multi-line one, and either without the
 * spaces at its ends, since the bare name could print alone), whatever else in the
 * text is wrong, so a term printed alone is masked too. Nothing for text that
 * isn't a JSON object; the whole value is masked line by line as a job
 * secret already. Never throws.
 */
export function repertoireMasks(raw) {
  if (!set(raw)) return [];
  const v = parseJson(raw);
  if (!isObject(v) || !Array.isArray(v.private_terms)) return [];
  const out = new Set();
  for (const t of v.private_terms) {
    if (typeof t !== "string") continue;
    for (const line of t.split(/\r?\n/)) if (line.trim() !== "") out.add(line).add(line.trim());
  }
  return [...out];
}

/**
 * The positions of private terms under three characters in a raw Library
 * config (REP-0010): each would refuse most Lessons and turn every match in
 * the deploy's log into ***, so repertoire-config-set.sh warns. Positions
 * only, never a term. Never throws.
 */
export function shortPrivateTerms(raw) {
  const v = set(raw) ? parseJson(raw) : undefined;
  if (!isObject(v) || !Array.isArray(v.private_terms)) return [];
  return v.private_terms.flatMap((t, i) => (typeof t === "string" && [...t].length < 3 ? [i] : []));
}

/** "$.themes[2]" -> "themes[2]". */
const member = (path) => String(path ?? "").replace(/^\$\.?/, "") || "the config";

/**
 * POLYPHONY_REPERTOIRE_CONFIG composed with its sources and judged by
 * Repertoire's loader for `environment`: { ok: true, value } (REPERTOIRE_CONFIG's
 * text) or { ok: false, reason, reasons } with every gap. Never echoes a value.
 * required: Themes and Source labels the config must hold (staging's seed
 * vocabulary), named when missing. Production refuses an empty private_terms
 * list, which the loader accepts: it would go live with no private-term check
 * (D-400).
 */
export function readRepertoireConfig(raw, sources = {}, environment = "staging", { required } = {}) {
  const fail = (reasons) => ({ ok: false, reason: reasons.join("; "), reasons });
  const reasons = [];
  let v;
  if (!set(raw)) reasons.push(`${REPERTOIRE_CONFIG_VAR} is not set`);
  else {
    v = parseJson(raw);
    if (!isObject(v)) {
      reasons.push(`${REPERTOIRE_CONFIG_VAR} must be a JSON object of Repertoire's Library config (themes, security_themes, source_labels, evidence_hosts, private_terms, the numbers)`);
      v = undefined;
    }
  }
  if (v !== undefined && Object.hasOwn(v, "content_licence")) reasons.push(`${REPERTOIRE_CONFIG_VAR} names content_licence, which the deploy composes: it is POLYPHONY_CONTENT_LICENCE`);
  for (const [k, name] of Object.entries(REPERTOIRE_SOURCES)) if (!set(sources[k])) reasons.push(`${name} is not set (Repertoire's content_licence is it)`);
  if (reasons.length) return fail(reasons);
  const composed = JSON.stringify({ ...v, content_licence: sources.contentLicence });
  if (repertoire === null) return fail([`${REPERTOIRE_CONFIG_VAR} can't be checked: Repertoire's config loader isn't built here (development/scripts/check.sh --only edge-wasm)`]);
  const noTerms = environment === "production" && Array.isArray(v.private_terms) && v.private_terms.length === 0
    ? [`${REPERTOIRE_CONFIG_VAR}: private_terms is empty; production needs the Owner's private terms (D-400)`]
    : [];
  const checked = repertoire.checkConfig(composed, environment);
  if (!checked.ok) {
    const e = checked.error;
    const problems = e?.detail?.problems;
    if (Array.isArray(problems) && problems.length) {
      return fail(problems.map((p) => `${REPERTOIRE_CONFIG_VAR}: Repertoire refuses ${member(p?.path)}${member(p?.path) === "content_licence" ? " (from POLYPHONY_CONTENT_LICENCE)" : ""} (${String(p?.rule ?? "refused")})`).concat(noTerms));
    }
    const rule = typeof e?.detail?.rule === "string" ? e.detail.rule : String(e?.type ?? "unknown");
    return fail([`${REPERTOIRE_CONFIG_VAR}: Repertoire refuses it in ${environment} (${rule})`, ...noTerms]);
  }
  if (noTerms.length) return fail(noTerms);
  const missing = [];
  for (const [key, what] of [["themes", "Theme"], ["source_labels", "Source label"]]) {
    const have = new Set(v[key]);
    for (const want of required?.[key] ?? []) if (!have.has(want)) missing.push(`${REPERTOIRE_CONFIG_VAR} lacks the ${what} ${JSON.stringify(want)}, which staging's seed uses (development/live/repertoire/staging-seed/config.json); add it`);
  }
  if (missing.length) return fail(missing);
  return { ok: true, value: composed };
}

/** What is wrong with POLYPHONY_REPERTOIRE_CONFIG and its sources in a process environment (every gap, joined), or null. */
export function repertoireConfigProblem(raw, env, environment = "staging", options = {}) {
  const r = readRepertoireConfig(raw, repertoireSourcesFrom(env), environment, options);
  return r.ok ? null : r.reason;
}
