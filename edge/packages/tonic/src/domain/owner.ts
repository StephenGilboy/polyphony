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
import type { ProfileDocument, ProfileVersion } from "./profile.ts";
import { secretFindings } from "./secrets.ts";
import type { OwnerTool } from "./tools.ts";

/** The largest arguments tonic.draft_profile takes: the parser's 256 KiB and room for the wrapper. */
export const MAX_DRAFT_ARGS_BYTES = 260 * 1024;

export type OwnerArgs =
  /** `text`: the document, serialised for the parser. */
  | { readonly tool: "tonic.draft_profile"; readonly text: string }
  | { readonly tool: Exclude<OwnerTool, "tonic.draft_profile"> };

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
  return { ok: false };
}

export type Finding = { readonly path: string; readonly rule: string };

export type DraftCheck =
  | { readonly ok: true; readonly document: ProfileDocument; readonly canonical: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly findings: readonly Finding[] };

/**
 * The parser's verdict on `text` (it stops at its first finding), then every
 * finding of the secret-pattern net, `credentials` being the writer's own
 * key material. Paths and rules only: the parser's sample is dropped.
 */
export function checkDraft(text: string, credentials: readonly string[]): DraftCheck {
  const parsed = parseProfileDocument(text);
  if (!parsed.ok) return { ok: false, findings: [{ path: parsed.error.path, rule: parsed.error.rule }] };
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
  rows.sort((a, b) => (a.from === b.from ? (a.version < b.version ? -1 : 1) : a.from === null ? 1 : b.from === null ? -1 : a.from < b.from ? 1 : -1));
  return okJson({ times: "unsigned", versions: rows });
}
