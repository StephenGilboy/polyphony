// The Antiphon Tools' flows (ANT-0003): what each reads, in what order, and
// which package call judges it. No rule lives here: every decision is
// antiphon-core's, and every answer is mapped by domain/tools.ts.
import { type RetentionCutoffs, acceptMessage, acknowledgement, intake, myMessage } from "@polyphony/antiphon";
import type { Args } from "../domain/args.ts";
import { type SendLimits, countWindows, isLimitReached, referenceFrom } from "../domain/limits.ts";
import { type Caller, type MineEntry, type ToolOutcome, internal, limitRefusal, mineEntry, notTakingMessages, okAnswer, refusedChat, refusedMessage } from "../domain/tools.ts";
import type { Form } from "../domain/words.ts";
import { runOwnerTool } from "./owner.ts";
import type { BurstLimiter } from "./motif.ts";
import type { AntiphonStore, Queue, Stored } from "./storage.ts";

/**
 * What a Tool may use: the clock (seconds, read once per call), the caller
 * and Grant from the verified claims, the store, the send limits (null: not
 * configured), the burst guard (null: none bound) and the Triage Queue.
 */
export type ToolContext = {
  readonly now: number;
  readonly caller: Caller;
  /** The Grant the call came through: what an Owner's change is recorded under. */
  readonly grant: string;
  readonly store: AntiphonStore;
  /** What is due to be deleted now: no Tool shows or changes it, whether or not the purge has run (ANT-0007). */
  readonly cutoffs: RetentionCutoffs;
  readonly limits: SendLimits | null;
  readonly burst: BurstLimiter | null;
  readonly queue: Queue;
};

export async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  switch (args.tool) {
    case "antiphon.intake":
      return { ...(await intakeTool(args.text, args.category, ctx)), count: args.keys };
    case "antiphon.send":
      if (ctx.caller.kind === "chat") return { ...refusedChat(), count: args.keys };
      return { ...(await sendTool(args.text, args.category, ctx.caller.subject, ctx)), count: args.keys };
    case "antiphon.my_messages":
      if (ctx.caller.kind === "chat") return refusedChat();
      return myMessagesTool(ctx.caller.subject, ctx);
    default:
      return runOwnerTool(args, ctx);
  }
}

/** antiphon.intake: the next step for a partial Message. Writes nothing. */
async function intakeTool(text: string, category: string | undefined, ctx: ToolContext): Promise<ToolOutcome> {
  const vocabulary = await ctx.store.vocabulary();
  if (vocabulary === null) return notTakingMessages();
  const answer = intake(vocabulary, text);
  if (answer.ok) return okAnswer(answer.value);
  if (answer.error.type === "Refused" && answer.error.detail.argument === "partial") {
    return refusedMessage(answer.error.detail.problems, formOf(vocabulary, category));
  }
  return internal(answer.error.type === "Refused" ? `refused:${answer.error.detail.argument}` : answer.error.type);
}

/** The chosen Category's form, for a refusal's labels: antiphon-core's own answer for that Category alone. */
function formOf(vocabulary: string, category: string | undefined): Form | undefined {
  if (category === undefined) return undefined;
  const answer = intake(vocabulary, JSON.stringify({ category }));
  return answer.ok && answer.value.step === "form" ? answer.value.form : undefined;
}

/**
 * antiphon.send, for a verified caller (FU-320; the chat Subject never gets
 * here). Every limit is checked before any write or Queue message, and a
 * Message's text goes to antiphon-core unchanged (FU-075).
 */
async function sendTool(text: string, category: string | undefined, subject: string, ctx: ToolContext): Promise<ToolOutcome> {
  if (ctx.limits === null || ctx.burst === null) return limitRefusal("limits_unset");
  const limits = ctx.limits;
  const vocabulary = await ctx.store.vocabulary();
  if (vocabulary === null) return notTakingMessages();
  const accepted = acceptMessage(vocabulary, text, { verified: subject });
  if (!accepted.ok) {
    if (accepted.error.type === "Refused" && accepted.error.detail.argument === "message") {
      return refusedMessage(accepted.error.detail.problems, formOf(vocabulary, category));
    }
    return internal(accepted.error.type === "Refused" ? `refused:${accepted.error.detail.argument}` : accepted.error.type);
  }
  const burst = await ctx.burst.limit({ key: subject });
  if (!burst.success) return limitRefusal("limit:burst");

  const minute = Math.floor(ctx.now / 60);
  const a = accepted.value;
  const counts = countWindows(subject, ctx.now).map((w) => ({ key: w.key, start: w.start, max: limits[w.limit], shared: w.limit === "global_per_day" }));
  let stored: Stored;
  try {
    stored = await ctx.store.storeSend(
      {
        reference: referenceFrom(crypto.getRandomValues(new Uint8Array(8))),
        senderKey: subject,
        stored: a.stored,
        hash: a.hash,
        duplicateKey: a.duplicate_key,
        category: a.category,
        formRevision: a.form_revision,
        minute,
      },
      counts,
      minute - limits.duplicate_window_minutes,
    );
  } catch (e) {
    return isLimitReached(e) ? limitRefusal("limit:reached") : internal("store");
  }

  const ack = acknowledgement(vocabulary, a.category, stored.reference);
  if (!ack.ok) return internal(`acknowledgement:${ack.error.type}`);
  const answer = { ...okAnswer(ack.value), reason: stored.kind === "new" ? null : stored.kind };
  if (stored.kind !== "new") return answer;
  // After the answer, so that a new text takes no longer than a repeat or a
  // Blocked sender's (D-444). If it fails, ANT-0004's sweep queues the Message.
  return {
    ...answer,
    later: async () => {
      await ctx.queue.send({ reference: stored.reference });
      await ctx.store.markQueued(stored.reference, minute);
    },
  };
}

/**
 * antiphon.my_messages, for a verified caller: the rows keyed by the claims'
 * Subject, each passed through antiphon-core's my_message, which decides
 * ownership from the Stored Message's own sender; a row it refuses as not
 * the caller's is left out (and counted in the log). What was dropped while
 * they were Blocked is listed as received. Never a Message's text.
 */
async function myMessagesTool(subject: string, ctx: ToolContext): Promise<ToolOutcome> {
  const rows = await ctx.store.messagesOf(subject, ctx.cutoffs);
  const messages: MineEntry[] = [];
  let notYours = 0;
  for (const row of rows) {
    // Null: dropped while they were Blocked. The query found it by this Subject, and it has nothing to check.
    const mine = row.stored === null ? { ok: true as const } : myMessage(typeof row.stored === "string" ? row.stored : "", { verified: subject });
    if (!mine.ok) {
      if (mine.error.type === "NotYours") {
        notYours++;
        continue;
      }
      return internal(`my_message:${mine.error.type}`);
    }
    const entry = mineEntry(row.reference, row.state, row.arrived_minute);
    if (entry === null) return internal("my_message:row");
    messages.push(entry);
  }
  return { ...okAnswer({ messages }), reason: notYours > 0 ? "not_yours" : null, count: messages.length };
}
