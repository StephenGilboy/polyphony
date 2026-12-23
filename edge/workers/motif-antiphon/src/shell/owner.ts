// The Owner's Tools' flows (ANT-0006). Reached only once the pipeline has
// seen the Owner's Subject. Every rule is antiphon-core's.
import { publicChanges } from "@polyphony/antiphon";
import { type OwnerArgs, isChanged, notFound, vocabularyAnswer, vocabularyChanged, vocabularyRefused, vocabularySet } from "../domain/owner.ts";
import { TOOL_SENDER_SET, TOOL_STATE_SET, TOOL_TRIAGE_SET, TOOL_VOCABULARY, TOOL_VOCABULARY_SET } from "../domain/names.ts";
import { type ToolOutcome, internal } from "../domain/tools.ts";
import { runReadTool } from "./reading.ts";
import type { ToolContext } from "./tools.ts";
import { runWriteTool } from "./writing.ts";

export async function runOwnerTool(args: OwnerArgs, ctx: ToolContext): Promise<ToolOutcome> {
  switch (args.tool) {
    case TOOL_VOCABULARY: {
      const version = await ctx.store.vocabularyVersion(args.revision);
      return version === null && args.revision !== undefined ? notFound() : vocabularyAnswer(version);
    }
    case TOOL_VOCABULARY_SET:
      return setVocabulary(args.text, args.replaces, ctx);
    case TOOL_TRIAGE_SET:
    case TOOL_STATE_SET:
    case TOOL_SENDER_SET:
      return runWriteTool(args, ctx);
    default:
      return runReadTool(args, ctx);
  }
}

/**
 * antiphon.vocabulary_set: checks the document, then stores it as the next
 * revision if the current one is still `replaces`. This publishes (D-446),
 * so the answer lists everything visitors see that changed.
 */
async function setVocabulary(text: string, replaces: number, ctx: ToolContext): Promise<ToolOutcome> {
  const current = await ctx.store.vocabularyVersion(undefined);
  const revision = current?.revision ?? 0;
  if (revision !== replaces) return vocabularyChanged(revision);
  let answer = publicChanges(current?.body ?? null, text);
  // A later core may refuse what an earlier one accepted: the Owner must
  // still be able to replace it.
  const unreadable = !answer.ok && answer.error.type === "StoredInvalid";
  if (unreadable) answer = publicChanges(null, text);
  if (!answer.ok) {
    return answer.error.type === "Refused" ? vocabularyRefused(answer.error.detail.problems) : internal(answer.error.type);
  }
  if (current?.body === text) return vocabularySet(revision, [], false);
  const next = { revision: revision + 1, body: text, minute: Math.floor(ctx.now / 60), grant: ctx.grant };
  try {
    await ctx.store.addVocabulary(next, answer.value.forms);
  } catch (e) {
    if (!isChanged(e)) return internal("store");
    return vocabularyChanged((await ctx.store.vocabularyVersion(undefined))?.revision ?? 0);
  }
  return vocabularySet(next.revision, answer.value.published, unreadable);
}
