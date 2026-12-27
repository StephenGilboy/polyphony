// What is Fugue's own in its configuration (FUG-0003). Pure. The issuer, the
// keys and the environment are the shared pipeline's to read
// (@polyphony/motif); fugue-core still judges the config, the index keys and
// the secrets when the shell builds them.

/** What is wrong with it, by name only: never its value. */
export type ConfigProblem =
  | "missing-fugue-config"
  | "missing-duplicate-key-secret"
  | "missing-cursor-keys"
  | "malformed-cursor-keys"
  | "missing-owner-subject"
  | "owner-subject-in-config"
  | "malformed-fugue-config";

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: ConfigProblem };

export type CursorKey = { readonly kid: string; readonly secret: string };
export type CursorKeys = { readonly current: CursorKey; readonly accepted: readonly CursorKey[] };

/** Fugue's config text (`FUGUE_CONFIG`): present; fugue-core checks the rest. */
export function parseFugueConfig(value: unknown): Parsed<string> {
  return typeof value === "string" && value.length > 0 ? { ok: true, value } : { ok: false, problem: "missing-fugue-config" };
}

/** The duplicate-key secret (`FUGUE_DUPLICATE_KEY_SECRET`): present; fugue-core checks the rest. */
export function parseDuplicateKeySecret(value: unknown): Parsed<string> {
  return typeof value === "string" && value.length > 0 ? { ok: true, value } : { ok: false, problem: "missing-duplicate-key-secret" };
}

/**
 * The Feed cursor keys (`FUGUE_CURSOR_KEYS`): `{"current":{"kid","secret"},"accepted":[...]}`.
 * Only its JSON shape is read here; fugue-core checks every member, the
 * kids and the secrets (and refuses bytes reused across the two secrets).
 */
export function parseCursorKeys(text: unknown): Parsed<CursorKeys> {
  if (typeof text !== "string" || text.length === 0) return { ok: false, problem: "missing-cursor-keys" };
  let value: unknown;
  try {
    value = text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    value = undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: "malformed-cursor-keys" };
  const { current, accepted } = value as { current?: unknown; accepted?: unknown };
  if (current === null || typeof current !== "object" || !Array.isArray(accepted)) return { ok: false, problem: "malformed-cursor-keys" };
  return { ok: true, value: value as CursorKeys };
}

/**
 * Whether readers' Responses are open (`FUGUE_RESPONSES`, FUG-0011, D-389):
 * only the exact text `open`. Anything else, a missing value included, is
 * closed, so a typo or a lost var never opens them.
 */
export function responsesOpen(value: unknown): boolean {
  return value === "open";
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Fugue's config text with the Owner's SubjectId put in from `OWNER_SUBJECT_ID`
 * (FUG-0011): the plain var every Motif takes it from, filled by the deploy
 * from {{owner-subject-id}}. A config that names `owner.subject` itself is
 * refused, so there is one source; fugue-core then checks the Subject and
 * every other member. Problems are named, never a value.
 */
export function withOwnerSubject(configText: string, subject: unknown): Parsed<string> {
  if (typeof subject !== "string" || subject.length === 0) return { ok: false, problem: "missing-owner-subject" };
  let value: unknown;
  try {
    value = configText.isWellFormed() ? JSON.parse(configText) : undefined;
  } catch {
    value = undefined;
  }
  if (!isObject(value) || Object.hasOwn(value, "__proto__")) return { ok: false, problem: "malformed-fugue-config" };
  const owner = Object.hasOwn(value, "owner") ? value["owner"] : {};
  if (!isObject(owner)) return { ok: false, problem: "malformed-fugue-config" };
  if (Object.hasOwn(owner, "subject")) return { ok: false, problem: "owner-subject-in-config" };
  return { ok: true, value: JSON.stringify({ ...value, owner: { ...owner, subject } }) };
}
