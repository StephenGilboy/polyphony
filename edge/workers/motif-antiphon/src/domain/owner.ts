// The Owner's Tools (ANT-0006). Pure. Which Tools are public is a closed
// list, so a Tool nobody lists is the Owner's (FU-788). Whether the caller is
// the Owner is Counterpoint's answer; this file only maps it.
import type { Result } from "@polyphony/counterpoint";
import { type CallAnswer, NOT_FOUND, type ParsedArgs, argsObject, refusedFor } from "@polyphony/motif/domain";
import { type ReadArgs, parseReadArgs } from "./inbox.ts";
import { TOOL_VOCABULARY, TOOL_VOCABULARY_SET } from "./names.ts";
import { type ToolOutcome, okAnswer } from "./tools.ts";
import { type WriteArgs, parseWriteArgs } from "./writing.ts";

const PUBLIC_TOOLS: ReadonlySet<string> = new Set(["antiphon.intake", "antiphon.send", "antiphon.my_messages"]);

/** Whether anyone holding the Tool's Scope may call it. Every other Tool also needs the Owner's Subject. */
export function isPublicTool(tool: string): boolean {
  return PUBLIC_TOOLS.has(tool);
}

/** Null when Counterpoint says the caller is the Owner; else the one fixed refusal, its reason only in the log. */
export function ownerRefusal(isOwner: Result<boolean>): CallAnswer | null {
  if (isOwner.ok && isOwner.value) return null;
  return refusedFor(isOwner.ok ? "not-owner" : `owner-check:${isOwner.error.type}`);
}

export type OwnerArgs =
  | ReadArgs
  | WriteArgs
  /** `revision`: undefined asks for the current one. */
  | { readonly tool: typeof TOOL_VOCABULARY; readonly revision: number | undefined }
  /** `text`: the Vocabulary document, serialised once for the core, which checks everything in it. */
  | { readonly tool: typeof TOOL_VOCABULARY_SET; readonly text: string; readonly replaces: number };

const wholeFrom = (min: number, v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= min;

/** An Owner Tool's arguments, or not ok: a wrong shape, or any key the Tool doesn't list. */
export function parseOwnerArgs(tool: string, argsJson: string): ParsedArgs<OwnerArgs> {
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  const parsed = parseReadArgs(tool, args) ?? parseWriteArgs(tool, args);
  if (parsed !== undefined) return parsed;
  const keys = Object.keys(args);
  if (tool === TOOL_VOCABULARY) {
    if (keys.length === 0) return { ok: true, value: { tool, revision: undefined } };
    return keys.length === 1 && wholeFrom(1, args.revision) ? { ok: true, value: { tool, revision: args.revision } } : { ok: false };
  }
  if (tool === TOOL_VOCABULARY_SET) {
    // Serialising again drops a repeated key before the core could refuse
    // it. Harmless: Cadence parsed the arguments already, and what is
    // checked, stored and shown as published is this same text.
    const { vocabulary, replaces } = args;
    if (keys.length !== 2 || vocabulary === null || typeof vocabulary !== "object" || Array.isArray(vocabulary) || !wholeFrom(0, replaces)) return { ok: false };
    return { ok: true, value: { tool, text: JSON.stringify(vocabulary), replaces } };
  }
  return { ok: false };
}

/** A Vocabulary version as stored. */
export type VocabularyVersion = { readonly revision: number; readonly body: string; readonly minute: number; readonly grant: string };

/** One thing visitors see that a new Vocabulary changed (antiphon-core's PublicChange). */
export type PublicChange = { readonly path: string; readonly old?: string | null; readonly new?: string | null };

/** The one answer to a revision or reference that isn't there. */
export function notFound(): ToolOutcome {
  return { result: NOT_FOUND, reason: null };
}

/** A version, with when it was set and through which Grant; or that none is set. */
export function vocabularyAnswer(version: VocabularyVersion | null): ToolOutcome {
  if (version === null) return okAnswer({ revision: 0, vocabulary: null });
  const { revision, body, minute, grant } = version;
  return okAnswer({ revision, set: new Date(minute * 60_000).toISOString(), grant, vocabulary: JSON.parse(body) as unknown });
}

/**
 * The Vocabulary is set: its revision, and every public thing that changed
 * (D-446). `beforeUnreadable` when the one before could no longer be read,
 * so everything is listed as new.
 */
export function vocabularySet(revision: number, published: readonly PublicChange[], beforeUnreadable: boolean): ToolOutcome {
  return okAnswer({ set: true, revision, published, ...(beforeUnreadable ? { before_unreadable: true } : {}) });
}

/** The document was refused: each problem by path and rule, never a value from it. Nothing is stored. */
export function vocabularyRefused(problems: readonly { readonly path: string; readonly rule: string }[]): ToolOutcome {
  return { ...okAnswer({ set: false, findings: problems.map(({ path, rule }) => ({ path, rule })) }), reason: "findings" };
}

/** `replaces` isn't the current revision, which is `revision`. Nothing is stored. */
export function vocabularyChanged(revision: number): ToolOutcome {
  return { ...okAnswer({ set: false, refusal: "changed", revision }), reason: "changed" };
}

/** The name of the CHECK whose failure means what was read has changed since (migrations/0002_vocabulary.sql). */
const CHANGED_CONSTRAINT = "antiphon_changed";

/** Whether a failed batch failed on the write guard, and on nothing else. */
export function isChanged(error: unknown): boolean {
  return error instanceof Error && error.message.includes(`CHECK constraint failed: ${CHANGED_CONSTRAINT}`);
}
