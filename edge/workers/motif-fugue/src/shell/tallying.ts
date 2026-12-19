// fugue.react and fugue.vote (FUG-0005): what each reads, in what order,
// which package call judges it, and what it writes. No rule lives here:
// the core checks the Reaction or Vote against the served Post, decides
// the change and the limit, and builds the answer in the public frame. The sender comes from
// the verified claims (motif.ts), never from an argument.
import { limitMessage, limits, notFound, pollAnswer, reactionAnswer, reactionChange, tallyLimits, voteChange } from "@polyphony/fugue";
import { isPostRefusal, limitRefusal, refusedResponse, windowsAt } from "../domain/respond.ts";
import { type Counts, INTERNAL, type ToolOutcome, UNAVAILABLE, notFoundAnswer, okAnswer, outcome, reasonOf } from "../domain/tools.ts";
import { type ToolContext, listedVersion } from "./reading.ts";
import type { TallyCounts } from "./storage.ts";

function counts(items = 0): Counts {
  return { items, hits: 0, appended: 0, synced: 0 };
}

function missing(ctx: ToolContext, reason: string): ToolOutcome {
  const a = notFoundAnswer(notFound(ctx.config), reason);
  return outcome(a.result, a.reason, counts());
}

/** The served Post's text and index, or the outcome that answers instead. */
async function served(ctx: ToolContext, slug: string) {
  const index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable") return { ok: false as const, outcome: outcome(UNAVAILABLE, index.reason, counts()) };
  if (index.kind === "none") return { ok: false as const, outcome: missing(ctx, "index-missing") };
  if (index.kind === "refused") return { ok: false as const, outcome: missing(ctx, index.reason) };
  const version = listedVersion(index.index, slug);
  if (version === undefined) return { ok: false as const, outcome: missing(ctx, "not-listed") };
  const text = await ctx.store.postText(version);
  if (text === undefined) return { ok: false as const, outcome: missing(ctx, "version-missing") };
  return { ok: true as const, index: index.index, text };
}

/**
 * The limit, before any Reaction or Vote (D-113): reserve this one in the
 * Send log, let the core decide on the sender's Reactions and Votes in the
 * last hour before it, release the reservation if it refuses. Undefined
 * when allowed; otherwise the outcome that answers.
 */
async function limited(ctx: ToolContext, kind: "reaction" | "vote", senderKey: string, slug: string): Promise<ToolOutcome | undefined> {
  const sender = ctx.sender;
  if (sender === undefined) return outcome(INTERNAL, "no-sender", counts());
  let reserved: { id: number; hour: number };
  try {
    reserved = await ctx.store.reserveTally(kind, senderKey, slug, ctx.now, windowsAt(ctx.now).hour);
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  const limit = tallyLimits(sender.wire, Math.max(0, reserved.hour - 1), undefined, ctx.config);
  if (limit.ok && limit.value === "allowed") return undefined;
  try {
    await ctx.store.release(reserved.id);
  } catch {
    // Left reserved: it counts against this sender for at most the hour.
    return outcome(INTERNAL, "storage", counts());
  }
  if (!limit.ok) return outcome(INTERNAL, reasonOf(limit.error), counts());
  const message = limitMessage(limit.value);
  const a = limitRefusal(message.ok ? message.value : null);
  return outcome(a.result, a.reason, counts());
}

/** A refusal of the reader's Reaction or Vote: the Post's own refusal is not-found; the rest name paths and hints only. */
function refused(ctx: ToolContext, error: Parameters<typeof refusedResponse>[0], what: "Reaction" | "Vote"): ToolOutcome {
  if (isPostRefusal(error)) return missing(ctx, reasonOf(error));
  const a = refusedResponse(error, what);
  return outcome(a.result, a.reason, counts());
}

/** The most grouped Reaction counts read back: the binding's ceiling for a Post's Reactions. */
function reactionCeiling(): number {
  return limits().items.public_post?.["answers.reactions"] ?? 0;
}

/** The most grouped counts read back for one Poll: the binding's ceiling for a Post's Polls. */
function pollCeiling(): number {
  return limits().items.public_post?.["answers.polls"] ?? 0;
}

function wireOf(c: TallyCounts): { verified: Record<string, number>; web: Record<string, number> } {
  return { verified: c.verified, web: c.web };
}

/**
 * fugue.react: the Post as fugue.read serves it, the core's change from the
 * sender's stored Reaction, the limit, then one upsert keyed by the Post and
 * the sender with the counts read back, built by the core.
 */
export async function react(ctx: ToolContext, slug: string, text: string): Promise<ToolOutcome> {
  const sender = ctx.sender;
  if (sender === undefined) return outcome(INTERNAL, "no-sender", counts());
  const post = await served(ctx, slug);
  if (!post.ok) return post.outcome;
  const key = sender.called.sender_key;
  let previous: string | undefined;
  try {
    previous = await ctx.store.reaction(slug, key);
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  const change = reactionChange(previous === undefined ? undefined : JSON.stringify({ reaction: previous }), text);
  if (!change.ok) return refused(ctx, change.error, "Reaction");

  const over = await limited(ctx, "reaction", key, slug);
  if (over !== undefined) return over;

  let grouped: TallyCounts;
  try {
    grouped =
      change.value.change === "unchanged"
        ? await ctx.store.reactionCounts(slug, reactionCeiling())
        : await ctx.store.setReaction(slug, key, sender.called.kind === "verified", change.value.to, ctx.now, reactionCeiling());
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  if (grouped.overCeiling) return outcome(INTERNAL, "tallies-over-ceiling", counts());
  const answer = reactionAnswer(slug, wireOf(grouped), ctx.config);
  if (!answer.ok) return outcome(INTERNAL, reasonOf(answer.error), counts());
  return outcome(okAnswer(answer.value), change.value.change === "unchanged" ? "unchanged" : null, counts(1));
}

/**
 * fugue.vote: as fugue.react, for one Poll of the served Post. A stored
 * Vote whose choice the served revision no longer offers is replaced as if
 * there were none (FU-366): the core refuses it as a previous Vote, and the
 * new Vote is checked on its own.
 */
export async function vote(ctx: ToolContext, slug: string, poll: string, text: string): Promise<ToolOutcome> {
  const sender = ctx.sender;
  if (sender === undefined) return outcome(INTERNAL, "no-sender", counts());
  const post = await served(ctx, slug);
  if (!post.ok) return post.outcome;
  const key = sender.called.sender_key;
  let stored: string | undefined;
  try {
    stored = await ctx.store.vote(slug, poll, key);
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  const previous = stored === undefined ? undefined : JSON.stringify({ poll, choice: stored });
  let change = voteChange(post.index, slug, post.text, previous, text);
  // Refused with a stored Vote: judge the new Vote alone, and answer its
  // own result, so a refusal never names the stored Vote's paths.
  if (!change.ok && previous !== undefined) change = voteChange(post.index, slug, post.text, undefined, text);
  if (!change.ok) return refused(ctx, change.error, "Vote");

  const over = await limited(ctx, "vote", key, slug);
  if (over !== undefined) return over;

  let grouped: TallyCounts;
  try {
    grouped =
      change.value.change === "unchanged"
        ? await ctx.store.pollCounts(slug, poll, pollCeiling())
        : await ctx.store.setVote(slug, change.value.to.poll, key, sender.called.kind === "verified", change.value.to.choice, ctx.now, pollCeiling());
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  if (grouped.overCeiling) return outcome(INTERNAL, "tallies-over-ceiling", counts());
  const answer = pollAnswer(post.index, slug, post.text, poll, wireOf(grouped), ctx.config);
  if (!answer.ok) return outcome(INTERNAL, reasonOf(answer.error), counts());
  return outcome(okAnswer(answer.value), change.value.change === "unchanged" ? "unchanged" : null, counts(1));
}
