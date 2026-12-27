// What the Owner's agents hand Lessons in with (REP-0004, D-465).
//
// repertoire.my_proposals lists what they handed in, over every project and
// Grant, and what became of it (D-420).
//
// repertoire.propose: an agent of the Owner's hands one Lesson in. It becomes an open Proposal marked as an agent's, which nobody
// can approve yet, or nothing is stored and the answer says what to do.
//
// The order is the rule here, because an answer about a private term must
// cost something and must never come free with another one:
//   1. who calls: the Owner's own connection, before anything is read;
//   2. the caps: without them in the Library config, closed;
//   3. the first write counts the try and takes one of the day's places;
//   4. every other fault is looked for, and named with the place given back;
//   5. the last write judges the day's refusals and the queue again, and only
//      then stores the Proposal or says that it holds a private term.
// A call that got no place at 3 can only find its own open Proposal again (a
// timed-out call sent twice); otherwise it hears which cap was met.
import { checkConfig, duplicateWords, indexRow, myProposal, proposalSummary } from "@polyphony/repertoire";
import { MAX_OPEN_PROPOSALS } from "../domain/limits.ts";
import { MY_PROPOSALS_PAGE, type MyRow, alreadyOpen, capped, handedIn, missingLessons, myProposalsAnswer, notSetUp, notTakenFor, privateTerm } from "../domain/propose.ts";
import { type ToolOutcome, failure } from "../domain/tools.ts";
import { type Linked, PROPOSE, checkProposal, ownersAudiences } from "./curation-context.ts";
import { type ToolContext, dayOf } from "./reading.ts";

/** The places, from 0, of the Supersede links whose Lesson isn't in the library. */
function missingLinks(ctx: ToolContext, linked: Extract<Linked, { ok: true }>): number[] {
  const found = new Set(
    linked.records.map((r) => {
      const row = indexRow(r, ctx.environment);
      return row.ok ? row.value.id : undefined;
    }),
  );
  return linked.ids.flatMap((id, i) => (found.has(id) ? [] : [i]));
}

export async function proposeTool(ctx: ToolContext, text: string): Promise<ToolOutcome> {
  const owner = ownersAudiences(ctx);
  if (!owner.ok) return owner.out;
  const { audiences } = owner;
  const config = checkConfig(ctx.config, ctx.environment);
  if (!config.ok) return failure(config.error);
  const caps = config.value.agent_caps ?? null;
  if (caps === null) return notSetUp();

  const day = dayOf(ctx.now);
  const took = await ctx.store.takePlace(day, caps, MAX_OPEN_PROPOSALS);
  if (took === "tries" || took === "closed") return capped(took);

  const [used, inPublic] = await Promise.all([ctx.store.inUse(audiences), ctx.store.inPublic()]);
  const checked = await checkProposal(ctx, text, 0, PROPOSE, { audiences, used, inPublic, agents: [] });
  if (took !== "taken") {
    const reference = checked.ok ? await ctx.store.openHandIn(checked.proposed.stored, ctx.who.grant) : undefined;
    return reference === undefined ? capped(took) : alreadyOpen(reference);
  }
  const named = async (fault: ToolOutcome) => ((await ctx.store.givePlaceBack(day, caps)) ? fault : capped("closed"));
  if (!checked.ok) return "out" in checked ? checked.out : named(notTakenFor(checked.refused));
  const { proposed, linked } = checked;
  const missing = missingLinks(ctx, linked);
  if (missing.length > 0) return named(missingLessons(missing));

  // Read for one with a private term too, so that how long an answer takes says nothing more than the answer.
  const words = duplicateWords(proposed.stored, ctx.environment);
  if (!words.ok) return failure(words.error);
  const duplicates = await ctx.store.duplicates(words.value.match);
  const found = await ctx.store.recordsInOrder(duplicates);
  const summary = proposalSummary(ctx.config, proposed.stored, linked.records, found, used, [], ctx.environment);
  if (!summary.ok) return failure(summary.error);

  const row = { reference: proposed.reference, stored: proposed.stored, securityChange: summary.value.security_change, duplicates, day, titleKey: proposed.title_key, learnedKey: proposed.learned_key };
  const written = await ctx.store.handIn(row, proposed.private_term, caps, MAX_OPEN_PROPOSALS, ctx.who);
  if (written.end === "repeat") return alreadyOpen(written.reference);
  if (written.end !== "last") return capped(written.end);
  return proposed.private_term ? privateTerm() : handedIn(summary.value);
}

/** The agents' Proposals, newest first, each as the core lets their own list show it; those of the calling Grant are marked. */
export async function myProposalsTool(ctx: ToolContext): Promise<ToolOutcome> {
  const owner = ownersAudiences(ctx);
  if (!owner.ok) return owner.out;
  const { rows, total } = await ctx.store.handedIn(MY_PROPOSALS_PAGE);
  // Only the Source labels: the list says nothing of a Theme or a site.
  const used = { themes: [], labels: await ctx.store.usedLabels(owner.audiences), sites: [] };
  const mine: MyRow[] = [];
  for (const r of rows) {
    const shown = myProposal(ctx.config, r.stored, used, ctx.environment);
    if (!shown.ok) return failure(shown.error);
    mine.push({ shown: shown.value, state: r.state, declineReason: r.declineReason, thisConnection: r.grant === ctx.who.grant });
  }
  return myProposalsAnswer(mine, total - rows.length);
}
