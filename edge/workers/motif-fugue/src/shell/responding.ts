// The readers' Tools' flows (FUG-0005): what each reads, in what order,
// which package call judges it, and what it writes. No rule lives here:
// every decision is fugue-core's, and every answer is mapped by
// domain/respond.ts and domain/tools.ts. The sender comes from the verified
// claims (motif.ts), never from an argument.
import { acceptResponse, acknowledgement, duplicateKeyExpired, limitMessage, notFound, pendingDisposition, responseLimits } from "@polyphony/fugue";
import { acknowledged, before, isPostRefusal, limitRefusal, refusedResponse, windowsAt } from "../domain/respond.ts";
import { type Counts, INTERNAL, type ToolOutcome, UNAVAILABLE, notFoundAnswer, outcome, reasonOf } from "../domain/tools.ts";
import { type ToolContext, listedVersion } from "./reading.ts";
import type { Reserved } from "./storage.ts";

function counts(items = 0): Counts {
  return { items, hits: 0, appended: 0, synced: 0 };
}

/** The core's not-found answer for a Post that can't be answered, with the reason for the log. */
function missing(ctx: ToolContext, reason: string): ToolOutcome {
  const a = notFoundAnswer(notFound(ctx.config), reason);
  return outcome(a.result, a.reason, counts());
}

/**
 * fugue.respond: the Post as fugue.read serves it, the core's check of the
 * Response (stored unconfirmed until FU-090 lands, FU-771), the limits
 * (a reservation in the Send log, released on a refusal), then one
 * transaction for the Response and its duplicate key, then the moderation
 * job with the reference only (D-118), then the fixed acknowledgement. A
 * duplicate gets the same acknowledgement with nothing stored or queued.
 * If the Queue send fails, the Response and its key are deleted again and
 * the answer is internal: nothing is half-stored (plan drift 4).
 */
export async function respond(ctx: ToolContext, slug: string, response: string): Promise<ToolOutcome> {
  const sender = ctx.sender;
  if (sender === undefined) return outcome(INTERNAL, "no-sender", counts());
  const ack = acknowledgement(ctx.config);
  const pending = pendingDisposition();
  if (!ack.ok) return outcome(INTERNAL, reasonOf(ack.error), counts());
  if (!pending.ok) return outcome(INTERNAL, reasonOf(pending.error), counts());

  const index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable") return outcome(UNAVAILABLE, index.reason, counts());
  if (index.kind === "none") return missing(ctx, "index-missing");
  if (index.kind === "refused") return missing(ctx, index.reason);
  const version = listedVersion(index.index, slug);
  if (version === undefined) return missing(ctx, "not-listed");
  const postText = await ctx.store.postText(version);
  if (postText === undefined) return missing(ctx, "version-missing");

  const accepted = acceptResponse(index.index, slug, postText, response, sender.wire, "unconfirmed", ctx.keys, ctx.config);
  if (!accepted.ok) {
    if (isPostRefusal(accepted.error)) return missing(ctx, reasonOf(accepted.error));
    const a = refusedResponse(accepted.error);
    return outcome(a.result, a.reason, counts());
  }

  // Every limit before any Response or Queue message (D-113): reserve this
  // send in the Send log, let the core decide on the counts before it, and
  // release the reservation if it refuses (plan drift 3).
  let reserved: Reserved;
  try {
    reserved = await ctx.store.reserve("response", accepted.value.sender_key, slug, ctx.now, windowsAt(ctx.now));
  } catch {
    // One transaction: nothing reserved, stored or queued.
    return outcome(INTERNAL, "storage", counts());
  }
  const limit = responseLimits(sender.wire, before(reserved.counts), Math.max(0, reserved.everyone - 1), ctx.config);
  if (!limit.ok || limit.value !== "allowed") {
    await ctx.store.release(reserved.id);
    if (!limit.ok) return outcome(INTERNAL, reasonOf(limit.error), counts());
    const message = limitMessage(limit.value);
    const a = limitRefusal(message.ok ? message.value : null);
    return outcome(a.result, a.reason, counts());
  }

  // The same Response inside the duplicate window: the acknowledgement,
  // nothing stored or queued. Past the window, the old key goes in the same
  // transaction as the new Response; the core decides the window.
  const storedAt = await ctx.store.duplicateStoredAt(accepted.value.duplicate_key);
  let expired: number | undefined;
  if (storedAt !== undefined) {
    const past = duplicateKeyExpired(storedAt, ctx.now, ctx.config);
    if (!past.ok) return outcome(INTERNAL, reasonOf(past.error), counts());
    if (!past.value) return outcome(acknowledged(ack.value), "duplicate", counts());
    expired = storedAt;
  }

  const id = crypto.randomUUID();
  let stored: "stored" | "duplicate";
  try {
    stored = await ctx.store.storeResponse({
    id,
    post: slug,
    sender_key: accepted.value.sender_key,
    ip_key: accepted.value.ip_key ?? null,
    row: JSON.stringify(accepted.value.response),
    disposition: pending.value,
    arrived: ctx.now,
    duplicate_key: accepted.value.duplicate_key,
    }, expired);
  } catch {
    // Nothing was stored (one transaction), and nothing is queued.
    return outcome(INTERNAL, "storage", counts());
  }
  if (stored === "duplicate") return outcome(acknowledged(ack.value), "duplicate", counts());

  try {
    await ctx.queue.send({ reference: id });
  } catch {
    try {
      await ctx.store.unstoreResponse(id, accepted.value.duplicate_key);
    } catch {
      // Left with queued_at null; FUG-0006 deals with such rows.
      return outcome(INTERNAL, "not_queued", counts());
    }
    return outcome(INTERNAL, "queue-failed", counts());
  }
  try {
    await ctx.store.markQueued(id, ctx.now);
  } catch {
    // Stored and queued; only the queued time is missing.
    return outcome(acknowledged(ack.value), "queued-at-unset", counts(1));
  }
  return outcome(acknowledged(ack.value), null, counts(1));
}
