// Fugue's deploy config (FUG-0011 PR 3, FU-203, FU-353, FU-360): what the
// deploy and the guard run on POLYPHONY_FUGUE_CONFIG before it reaches
// Fugue's FUGUE_CONFIG var ({{fugue-config}}).
//
// The variable holds what only the Owner can say: Fugue's numbers (Notes,
// readers' lengths, limits, moderation, flood, Feed, retention, the date
// skew), the frame's `about` sentence (D-75, D-103: what Fugue answers, not
// Tonic's) and the licence's url and notice. The rest is composed from
// variables the deploy already holds, so one value never has two spellings:
//   frame.licence.name      POLYPHONY_CONTENT_LICENCE (D-119)
//   frame.licence.requests  POLYPHONY_LICENCE_REQUEST_POINTER (D-103)
//   frame.source            POLYPHONY_TONIC_FRAME's source (the site's code, D-103)
//   readers.protected_names POLYPHONY_OWNER_DISPLAY_NAME and POLYPHONY_SITE_NAME (D-115)
//   readers.chat_subject    FUGUE_CHAT_SUBJECT, below
// owner.subject is never in FUGUE_CONFIG: Fugue's shell fills it from its
// OWNER_SUBJECT_ID var ({{owner-subject-id}}), the one pattern for Motifs,
// and refuses a FUGUE_CONFIG that names it. So the variable may name none
// of these members.
//
// The whole is judged by Fugue's own config loader (@polyphony/fugue, the
// core's check_config), with owner.subject filled from
// POLYPHONY_OWNER_SUBJECT_ID exactly as the shell fills it, so the deploy and
// Fugue can't disagree. Every problem names the member, its rule and its
// source, never a value (D-104, D-141). The loader is WASM, built by the
// gate's edge-wasm step (deploy/setup.sh --workers does it in every job that
// fills a Worker's config); without it, the check says so and refuses.
import { createHash } from "node:crypto";
import { HOST_VARS, originFor } from "../../../../edge/packages/testkit/src/environments.ts";

const fugue = await import("../../../../edge/packages/fugue/src/node.ts").catch(() => null);

export const FUGUE_CONFIG_VAR = "POLYPHONY_FUGUE_CONFIG";
export const FUGUE_CONFIG_PLACEHOLDER = "{{fugue-config}}";

/** The composed sources: the key the fill's facts carry, and the variable it comes from. */
export const FUGUE_SOURCES = Object.freeze({
  contentLicence: "POLYPHONY_CONTENT_LICENCE",
  licenceRequestPointer: "POLYPHONY_LICENCE_REQUEST_POINTER",
  tonicFrame: "POLYPHONY_TONIC_FRAME",
  ownerDisplayName: "POLYPHONY_OWNER_DISPLAY_NAME",
  siteName: "POLYPHONY_SITE_NAME",
  ownerSubjectId: "POLYPHONY_OWNER_SUBJECT_ID",
});

/**
 * The chat Subject Fugue's config names (readers.chat_subject). Cadence's
 * PublicChat calls as Counterpoint's reserved Subject `chat`, which isn't a
 * SubjectId, and Fugue refuses chat Responses until FU-084 and FU-772 give
 * it one; until then this fixed SubjectId stands in. It is SHA-256 of a
 * fixed label, so no Owner's or reader's derived SubjectId is it in practice,
 * and it is the same in every environment and every repo.
 */
export const FUGUE_CHAT_SUBJECT = createHash("sha256").update("polyphony/fugue/chat-subject/v1").digest("base64url");

// Each member the deploy composes or Fugue's shell fills: its path and where it comes from.
const COMPOSED = [
  [["frame", "source"], "it is POLYPHONY_TONIC_FRAME's source"],
  [["frame", "licence", "name"], "it is POLYPHONY_CONTENT_LICENCE"],
  [["frame", "licence", "requests"], "it is POLYPHONY_LICENCE_REQUEST_POINTER"],
  [["readers", "protected_names"], "they are POLYPHONY_OWNER_DISPLAY_NAME and POLYPHONY_SITE_NAME"],
  [["readers", "chat_subject"], "the deploy names it (FUGUE_CHAT_SUBJECT) until FU-084"],
  [["owner", "subject"], "it is POLYPHONY_OWNER_SUBJECT_ID, which Fugue reads from its OWNER_SUBJECT_ID var"],
];
// Where a loader problem at a composed path comes from, for the message.
const SOURCE_OF = {
  "frame.source": "from POLYPHONY_TONIC_FRAME's source",
  "frame.licence.name": "from POLYPHONY_CONTENT_LICENCE",
  "frame.licence.requests": "from POLYPHONY_LICENCE_REQUEST_POINTER",
  "readers.protected_names": "from POLYPHONY_OWNER_DISPLAY_NAME and POLYPHONY_SITE_NAME",
  "owner.subject": "from POLYPHONY_OWNER_SUBJECT_ID",
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const set = (v) => typeof v === "string" && v !== "";

function parseJson(text) {
  try {
    return text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

function has(v, path) {
  let at = v;
  for (const k of path) {
    if (!isObject(at) || !Object.hasOwn(at, k)) return false;
    at = at[k];
  }
  return true;
}

/** The composed sources read from a process environment (the deploy's jobs, the pre-flight). */
export function fugueSourcesFrom(env) {
  return Object.fromEntries(Object.entries(FUGUE_SOURCES).map(([k, name]) => [k, env?.[name]]));
}

/** Where a loader path comes from, for a message: "frame.source (from ...)", or the path alone. */
function named(path) {
  const p = String(path).replace(/^\$\.?/, "");
  const source = Object.entries(SOURCE_OF).find(([k]) => p === k || p.startsWith(`${k}.`) || p.startsWith(`${k}[`));
  return source ? `${p} (${source[1]})` : p || "the config";
}

/**
 * POLYPHONY_FUGUE_CONFIG composed with its sources and judged by Fugue's
 * loader: { ok, value } (FUGUE_CONFIG's text, without owner.subject) or
 * { ok: false, reason, reasons } with every gap. Never echoes a value.
 */
export function readFugueConfig(raw, sources = {}) {
  const fail = (reasons) => ({ ok: false, reason: reasons.join("; "), reasons });
  const reasons = [];
  let v;
  if (!set(raw)) reasons.push(`${FUGUE_CONFIG_VAR} is not set`);
  else {
    v = parseJson(raw);
    if (!isObject(v)) {
      reasons.push(`${FUGUE_CONFIG_VAR} must be a JSON object of Fugue's config sections (notes, frame, readers, limits, moderation, flood, feed, retention, owner)`);
      v = undefined;
    }
  }
  if (v !== undefined) {
    for (const [path, why] of COMPOSED) if (has(v, path)) reasons.push(`${FUGUE_CONFIG_VAR} names ${path.join(".")}, which the deploy composes: ${why}`);
  }
  for (const [k, name] of Object.entries(FUGUE_SOURCES)) if (!set(sources[k])) reasons.push(`${name} is not set${k === "tonicFrame" ? " (Fugue's frame.source is its source)" : ""}`);
  let source;
  if (set(sources.tonicFrame)) {
    const frame = parseJson(sources.tonicFrame);
    if (!isObject(frame) || !set(frame.source)) reasons.push("POLYPHONY_TONIC_FRAME doesn't read as a JSON object with a source, so Fugue's frame.source can't be composed");
    else source = frame.source;
  }
  if (reasons.length) return fail(reasons);
  const frame = isObject(v.frame) ? { ...v.frame, source, licence: isObject(v.frame.licence) ? { ...v.frame.licence, name: sources.contentLicence, requests: sources.licenceRequestPointer } : v.frame.licence } : v.frame;
  const readers = isObject(v.readers) ? { ...v.readers, protected_names: [...new Set([sources.ownerDisplayName, sources.siteName])], chat_subject: FUGUE_CHAT_SUBJECT } : v.readers;
  const composed = { ...v, ...(v.frame === undefined ? {} : { frame }), ...(v.readers === undefined ? {} : { readers }) };
  if (fugue === null) return fail([`${FUGUE_CONFIG_VAR} can't be checked: Fugue's config loader isn't built here (development/scripts/check.sh --only edge-wasm)`]);
  // As Fugue's shell loads it: with the Owner's SubjectId put in from OWNER_SUBJECT_ID.
  const owner = isObject(composed.owner) ? composed.owner : {};
  const loaded = fugue.loadConfig(JSON.stringify({ ...composed, owner: { ...owner, subject: sources.ownerSubjectId } }));
  if (!loaded.ok) {
    const problems = loaded.error?.detail?.problems;
    if (!Array.isArray(problems) || problems.length === 0) return fail([`${FUGUE_CONFIG_VAR}: Fugue refuses it (${String(loaded.error?.type ?? "unknown")})`]);
    return fail(problems.map((p) => `${FUGUE_CONFIG_VAR}: Fugue refuses ${named(p?.path)} (${String(p?.rule ?? "refused")})`));
  }
  return { ok: true, value: JSON.stringify(composed) };
}

/** Fugue's SITE_ORIGIN (FUG-0019): where a draft's link points, and the host its question names. */
export const SITE_ORIGIN_PLACEHOLDER = "{{site-origin}}";

/**
 * What Fugue's SITE_ORIGIN is filled with, from the environment's own host:
 * { ok, value } or { ok: false, reason }. An address that a question can't
 * name would stop all of Fugue, the public blog with it, once draft links
 * are open, so Fugue's own rule judges it here, before a deploy. Never
 * echoes the value.
 */
export function siteOrigin(env, hosts) {
  const origin = originFor(env, hosts);
  if (!origin.ok) return origin;
  if (fugue === null) return { ok: false, reason: "Fugue's SITE_ORIGIN can't be checked: Fugue's core isn't built here (development/scripts/check.sh --only edge-wasm)" };
  if (!fugue.draftPageHost(origin.value).ok) return { ok: false, reason: `${HOST_VARS[env]?.host ?? "the host"} can't be Fugue's SITE_ORIGIN: the question before publishing can't name it` };
  return { ok: true, value: origin.value };
}

/** What is wrong with POLYPHONY_FUGUE_CONFIG and its sources in a process environment (every gap, joined), or null. */
export function fugueConfigProblem(raw, env) {
  const r = readFugueConfig(raw, fugueSourcesFrom(env));
  return r.ok ? null : r.reason;
}
