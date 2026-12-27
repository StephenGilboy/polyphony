// What the curation Tools and repertoire.propose share (REP-0005, REP-0004):
// who the Owner is, the context the core's propose and publish need, built
// from the verified claims and the Worker's own values only, one Proposal's
// checks, and the Lessons a stored Proposal links to.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { type AgentText, type ContextWire, type InUseWire, type LabelsWire, type Proposed, approvalForm, proposalView, propose, searchScope } from "@polyphony/repertoire";
import { ownerOnly } from "../domain/curation.ts";
import { repertoireManifest } from "../domain/manifest.ts";
import { type RefusedProposal, refusedByForm, refusedProposal } from "../domain/refusals.ts";
import { type ToolOutcome, failure } from "../domain/tools.ts";
import { type ToolContext, dayOf } from "./reading.ts";
import type { Audiences } from "./storage.ts";

/**
 * The Tool names the injection net refuses in a Proposal. A Motif can't see
 * Cadence's full served list, so this is Repertoire's own manifest, the
 * names a Proposal is likeliest to aim at: every one, those closed in this
 * environment too, so that a text is judged alike everywhere; the generic call-shape
 * rules still catch any `<word>.<word>(`. Cadence's list is a follow-up.
 */
const NET_TOOL_NAMES: readonly string[] = repertoireManifest(CONTRACT_VERSION, true).tools.map((t) => t.name);

/** 16 lower-case hex digits from crypto.getRandomValues, fresh per Proposal (the package README's rule). */
function randomBits(): string {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The context propose needs, from the verified claims and the Worker's own
 * values only: the client is the calling Grant (Cadence sends no client
 * label yet, FU-824), never an argument. `madeBy` is which Tool makes the
 * Proposal, or the word in its row when it is published, which the core judges
 * (D-465).
 */
export function contextFor(ctx: ToolContext, madeBy: string): ContextWire {
  return { client_id: ctx.who.grant, client_name: null, environment: ctx.environment, made_by: madeBy, random: randomBits(), today: dayOf(ctx.now), tool_names: [...NET_TOOL_NAMES] };
}

/**
 * The Audiences of the caller, who must be the Owner or an agent on the
 * Owner's own connection: anyone else is refused, and an unusable Owner value
 * is unavailable. Asked first by every Private Tool, before any storage is
 * read.
 */
export function ownersAudiences(ctx: ToolContext): { readonly ok: true; readonly audiences: Audiences } | { readonly ok: false; readonly out: ToolOutcome } {
  const scope = searchScope(ctx.caller);
  if (!scope.ok) return { ok: false, out: failure(scope.error) };
  const refused = ownerOnly(scope.value.audiences);
  return refused === null ? { ok: true, audiences: scope.value.audiences } : { ok: false, out: refused };
}

/** The word for the Owner's own import, which repertoire.import alone says. Any other word is an agent's. */
export const IMPORT = "import";

/** The word for what an agent hands in, which repertoire.propose alone says. */
export const PROPOSE = "propose";

/** What a stored Proposal needs beside it: the linked Lessons' Records and all their ids, and its own Themes and Source label, to compare the others with. */
export type Linked = { readonly ok: true; readonly records: string[]; readonly ids: readonly string[]; readonly themes: readonly string[]; readonly label: string };

/** The stored Records of the Lessons a stored Proposal links to (the Owner sees every Audience), for the core's flag, its Themes and its Source label. */
export async function linkedRecords(ctx: ToolContext, stored: string, audiences: Audiences): Promise<Linked | { ok: false; out: ToolOutcome }> {
  const view = proposalView(stored, ctx.environment);
  if (!view.ok) return { ok: false, out: failure(view.error) };
  const { supersedes, themes, source_label: label } = view.value.proposal.text;
  const ids = supersedes.map((s) => s.id);
  return { ok: true, records: await ctx.store.records(ids, audiences), ids, themes, label };
}

/** What every Proposal in one call is checked beside: what published Lessons use, for the caller and in public, and the agents' Proposals an import is compared with. */
export type Beside = { readonly audiences: Audiences; readonly used: InUseWire; readonly inPublic: InUseWire; readonly agents: readonly AgentText[] };

/** A Proposal that passed, the ways it was refused, or an answer for the whole call. */
export type CheckedProposal =
  | { readonly ok: true; readonly proposed: Proposed; readonly linked: Extract<Linked, { ok: true }> }
  | { readonly ok: false; readonly refused: RefusedProposal }
  | { readonly ok: false; readonly out: ToolOutcome };

/**
 * One Proposal's checks, for an import and for what an agent hands in: the
 * core's propose (both nets; synthetic refused in production, a new Source
 * label only in D-450's shape and spelling, a new Evidence site only in
 * D-451's shape), then the approval form's link check (CTR-0010's rule)
 * through the core's own form builder, so that a Proposal that could never be
 * shown in a form is refused now, not when the Owner opens it. `index` is its
 * place in the call, from 0.
 *
 * That form is made as the Owner's import would have it, thrown away here, and
 * never an Approval request: an agent's Proposal has no form (D-465), and
 * approval.ts gives the core the word in the row.
 */
export async function checkProposal(ctx: ToolContext, text: string, index: number, madeBy: string, beside: Beside): Promise<CheckedProposal> {
  const { audiences, used, inPublic, agents } = beside;
  const proposed = propose(ctx.config, text, [], used, contextFor(ctx, madeBy));
  if (!proposed.ok) {
    const refused = refusedProposal(index, proposed.error, madeBy);
    return refused === undefined ? { ok: false, out: failure(proposed.error) } : { ok: false, refused };
  }
  const { stored } = proposed.value;
  const linked = await linkedRecords(ctx, stored, audiences);
  if (!linked.ok) return linked;
  const form = approvalForm(ctx.config, [stored], linked.records, used, inPublic, { made_by: IMPORT, agents: [...agents] }, ctx.environment);
  if (!form.ok) {
    const refused = refusedByForm(index, form.error, madeBy);
    return refused === undefined ? { ok: false, out: failure(form.error) } : { ok: false, refused };
  }
  return { ok: true, proposed: proposed.value, linked };
}

/** The Source labels and Evidence sites in use, as approval and publish take them: on the Lessons the caller may see, and on public ones. */
export async function labelsInUse(ctx: ToolContext, audiences: Audiences): Promise<LabelsWire> {
  const { store } = ctx;
  return { used: await store.usedLabels(audiences), public: await store.usedLabels(["public"]), used_sites: await store.usedSites(audiences), public_sites: await store.usedSites(["public"]) };
}

/** An Approval request's handle: 128 random bits from crypto.getRandomValues as 32 lower-case hex digits, the form's requestState. */
export function randomHandle(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
