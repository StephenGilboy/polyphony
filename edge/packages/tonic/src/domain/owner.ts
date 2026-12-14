// The Owner's Tools (TON-0007, D-351), pure: their arguments, the draft check
// (TON-0001's parser, then the secret-pattern net) and their answers. The
// Worker's shell reads and writes KV; every decision is here. An answer is
// one text block of JSON. A refusal names a path and a rule, never a value,
// since Cadence shows a client only a fixed text for a Tool error, a refused
// draft is an ok answer with `stored: false`.
import type { ToolResult } from "@polyphony/counterpoint";
import type { ParsedArgs } from "./args.ts";
import { type DiffLine, diffDocuments } from "./diff.ts";
import type { HistoryRow } from "./history.ts";
import { parseProfileDocument } from "./parse.ts";
import { type ProfileDocument, type ProfileVersion, isProfileVersion } from "./profile.ts";
import { secretFindings } from "./secrets.ts";

/** The largest arguments tonic.draft_profile takes: the parser's 256 KiB and room for the wrapper. */
export const MAX_DRAFT_ARGS_BYTES = 260 * 1024;

export type OwnerArgs =
  /** `text`: the document, serialised for the parser. */
  | { readonly tool: "tonic.draft_profile"; readonly text: string }
  /** `replaces`: the version the Owner expects to be current now; null when none is published. */
  | { readonly tool: "tonic.publish_profile" | "tonic.rollback_profile"; readonly version: ProfileVersion; readonly replaces: ProfileVersion | null }
  | { readonly tool: "tonic.withdraw_version"; readonly version: ProfileVersion }
  | { readonly tool: "tonic.show_draft" | "tonic.profile_versions" };

function plainObject(v: unknown): v is Readonly<Record<string, unknown>> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** The arguments of an Owner Tool, or not ok: a draft's `document` must be a JSON object, and nothing else is taken. */
export function parseOwnerArgs(tool: string, args: unknown): ParsedArgs<OwnerArgs> {
  if (!plainObject(args)) return { ok: false };
  const keys = Object.keys(args);
  if (tool === "tonic.draft_profile") {
    const document = args["document"];
    if (keys.length !== 1 || keys[0] !== "document" || !plainObject(document)) return { ok: false };
    return { ok: true, value: { tool, text: JSON.stringify(document) } };
  }
  if (tool === "tonic.show_draft" || tool === "tonic.profile_versions") return keys.length === 0 ? { ok: true, value: { tool } } : { ok: false };
  const version = args["version"];
  if (!isProfileVersion(version)) return { ok: false };
  if (tool === "tonic.withdraw_version") return keys.length === 1 ? { ok: true, value: { tool, version } } : { ok: false };
  if (tool === "tonic.publish_profile" || tool === "tonic.rollback_profile") {
    const replaces = args["replaces"];
    if (keys.length !== 2 || !("replaces" in args) || (replaces !== null && !isProfileVersion(replaces))) return { ok: false };
    return { ok: true, value: { tool, version, replaces } };
  }
  return { ok: false };
}

export type Finding = { readonly path: string; readonly rule: string };

export type DraftCheck =
  | { readonly ok: true; readonly document: ProfileDocument; readonly canonical: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly findings: readonly Finding[] };

/** Whether a document marked synthetic may be stored: only where Tonic runs locally (TON-0003's rule, kept when its command retired). */
export type SyntheticRule = "refuse" | "allow";

/**
 * The parser's verdict on `text` (it stops at its first finding), then a
 * document marked synthetic when `synthetic` is "refuse", then every
 * finding of the secret-pattern net, `credentials` being the writer's own
 * key material. Paths and rules only: the parser's sample is dropped.
 */
export function checkDraft(text: string, credentials: readonly string[], synthetic: SyntheticRule): DraftCheck {
  const parsed = parseProfileDocument(text);
  if (!parsed.ok) return { ok: false, findings: [{ path: parsed.error.path, rule: parsed.error.rule }] };
  if (synthetic === "refuse" && parsed.document.synthetic) return { ok: false, findings: [{ path: "synthetic", rule: "synthetic-document" }] };
  const secrets = secretFindings(parsed.document, credentials);
  if (secrets.length > 0) return { ok: false, findings: secrets.map((f) => ({ path: f.path, rule: f.rule })) };
  return { ok: true, document: parsed.document, canonical: parsed.canonical };
}

/** The current version as the shell found it: served, none published, or there but not servable. */
export type CurrentRef = { readonly version: ProfileVersion | null; readonly document: ProfileDocument | null; readonly unavailable: boolean };

function okJson(body: unknown): ToolResult {
  return { kind: "ok", content: [{ type: "text", text: JSON.stringify(body) }] };
}

function against(document: ProfileDocument, current: CurrentRef): { replaces: ProfileVersion | null; diff: DiffLine[]; current_unavailable?: true } {
  return {
    replaces: current.version,
    diff: diffDocuments(current.document, document),
    ...(current.unavailable ? { current_unavailable: true as const } : {}),
  };
}

/** A stored draft: its version and the diff against the current version (against nothing when there is none, or it can't be served). */
export function draftAnswer(version: ProfileVersion, document: ProfileDocument, current: CurrentRef): ToolResult {
  return okJson({ stored: true, version, ...against(document, current) });
}

/** A refused draft: nothing stored. */
export function refusedDraftAnswer(findings: readonly Finding[]): ToolResult {
  return okJson({ stored: false, findings });
}

/** The draft (null: none), its version and the diff. */
export function showDraftAnswer(draft: { readonly version: ProfileVersion; readonly document: ProfileDocument } | null, current: CurrentRef): ToolResult {
  if (draft === null) return okJson({ draft: null });
  return okJson({ draft: draft.document, version: draft.version, ...against(draft.document, current) });
}

/** A stored version as listed: its key id, or null when its metadata can't be read. */
export type StoredVersion = { readonly version: ProfileVersion; readonly kid: string | null };

/**
 * The stored versions, newest first by when each became current (the
 * unsigned history, D-232); versions the history doesn't know come last.
 * `key` is `current` when the version's key id is in Tonic's key set,
 * `retired` when it isn't, `unreadable` without one. Nothing is verified
 * here: publish and rollback verify before they sign (PR 3).
 */
export function versionsAnswer(input: {
  readonly stored: readonly StoredVersion[];
  readonly current: ProfileVersion | null;
  readonly knownKid: (kid: string) => boolean;
  readonly history: readonly HistoryRow[];
}): ToolResult {
  const times = new Map<string, HistoryRow>();
  for (const r of input.history) {
    const seen = times.get(r.version);
    if (seen === undefined || r.from > seen.from) times.set(r.version, r);
  }
  const rows = input.stored.map((s) => {
    const t = times.get(s.version);
    return {
      version: s.version,
      current: s.version === input.current,
      kid: s.kid,
      key: s.kid === null ? "unreadable" : input.knownKid(s.kid) ? "current" : "retired",
      from: t?.from ?? null,
      until: t === undefined ? null : t.until,
    };
  });
  // Newest first; a version history doesn't know last; on a tie (one
  // millisecond) the current one first, then by version.
  const rank = (r: (typeof rows)[number]) => [r.from === null ? 1 : 0, r.from === null ? "" : r.from, r.current ? 0 : 1] as const;
  rows.sort((a, b) => {
    const [ua, fa, ca] = rank(a);
    const [ub, fb, cb] = rank(b);
    if (ua !== ub) return ua - ub;
    if (fa !== fb) return fa < fb ? 1 : -1;
    if (ca !== cb) return ca - cb;
    return a.version < b.version ? -1 : 1;
  });
  return okJson({ times: "unsigned", versions: rows });
}

/** What a publishing Tool did. `unchanged`: the version was already current, signed with Tonic's key. */
export type WriteAction = "published" | "rolled_back" | "withdrawn" | "unchanged";

export function writeAnswer(done: { readonly action: WriteAction; readonly version: ProfileVersion; readonly replaces: ProfileVersion | null; readonly pruned: readonly ProfileVersion[] }): ToolResult {
  return okJson({ done: true, action: done.action, version: done.version, replaces: done.replaces, pruned: done.pruned });
}

/** A refused publish, rollback or withdraw: nothing was written. The detail names versions and key ids only. */
export function refusedWriteAnswer(refusal: string, detail: string): ToolResult {
  return okJson({ done: false, refusal, detail });
}
