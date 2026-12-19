// fugue.my_responses and fugue.withdraw (FUG-0005): what each reads and
// writes. No rule lives here: the core decides the listing window (D-377),
// what each listed Response shows, and both answers in the public frame.
// The sender comes from the verified claims (motif.ts), never an argument.
import { limits, listingSince, myResponses as listedResponses, withdrawn } from "@polyphony/fugue";
import { type Counts, INTERNAL, type ToolOutcome, okAnswer, outcome, reasonOf } from "../domain/tools.ts";
import type { ToolContext } from "./reading.ts";

function counts(items = 0): Counts {
  return { items, hits: 0, appended: 0, synced: 0 };
}

/** The most rows read: the binding's ceiling for `my_responses`' rows (the core's cap). */
function ceiling(): number {
  return limits().items.my_responses?.["rows"] ?? 0;
}

/**
 * fugue.my_responses: the sender's rows from the core's listing window
 * start, newest first, at most the ceiling, then the core's view of them.
 * Nothing to list is an ok answer with an empty list.
 */
export async function myResponses(ctx: ToolContext): Promise<ToolOutcome> {
  const sender = ctx.sender;
  if (sender === undefined) return outcome(INTERNAL, "no-sender", counts());
  const since = listingSince(ctx.now, ctx.config);
  if (!since.ok) return outcome(INTERNAL, reasonOf(since.error), counts());
  let rows: Awaited<ReturnType<ToolContext["store"]["myResponses"]>>;
  try {
    rows = await ctx.store.myResponses(sender.called.sender_key, since.value, ceiling());
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  const answer = listedResponses(rows, ctx.now, ctx.config);
  if (!answer.ok) return outcome(INTERNAL, reasonOf(answer.error), counts());
  return outcome(okAnswer(answer.value), null, counts(answer.value.body.responses.length));
}

/**
 * fugue.withdraw: one transaction keyed by the reference and the sender
 * (storage.ts), then the core's fixed answer, the same whether the
 * reference named one of the sender's Responses, someone else's or none.
 */
export async function withdraw(ctx: ToolContext, reference: string): Promise<ToolOutcome> {
  const sender = ctx.sender;
  if (sender === undefined) return outcome(INTERNAL, "no-sender", counts());
  const answer = withdrawn(ctx.config);
  if (!answer.ok) return outcome(INTERNAL, reasonOf(answer.error), counts());
  try {
    await ctx.store.withdrawResponse(reference, sender.called.sender_key);
  } catch {
    return outcome(INTERNAL, "storage", counts());
  }
  return outcome(okAnswer(answer.value), null, counts());
}
