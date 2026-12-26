// What the curation Tools share (REP-0005): the context the core's
// propose and publish need, built from the verified claims and the
// Worker's own values only, and the Lessons a stored Proposal links to.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { type ContextWire, type LabelsWire, type OriginWire, proposalView } from "@polyphony/repertoire";
import { repertoireManifest } from "../domain/manifest.ts";
import { type ToolOutcome, failure } from "../domain/tools.ts";
import { type ToolContext, dayOf } from "./reading.ts";
import type { Audiences } from "./storage.ts";

/**
 * The Tool names the injection net refuses in a Proposal. A Motif can't see
 * Cadence's full served list, so this is Repertoire's own manifest, the
 * names an imported Proposal is likeliest to aim at; the generic call-shape
 * rules still catch any `<word>.<word>(`. Cadence's list is a follow-up.
 */
const NET_TOOL_NAMES: readonly string[] = repertoireManifest(CONTRACT_VERSION).tools.map((t) => t.name);

/** 16 lower-case hex digits from crypto.getRandomValues, fresh per Proposal (the package README's rule). */
function randomBits(): string {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The context propose needs, from the verified claims and the Worker's own
 * values only: the client is the calling Grant (Cadence sends no client
 * label yet, FU-824), never an argument.
 */
export function contextFor(ctx: ToolContext): ContextWire {
  return { client_id: ctx.who.grant, client_name: null, environment: ctx.environment, made_by: IMPORTED.made_by, random: randomBits(), today: dayOf(ctx.now), tool_names: [...NET_TOOL_NAMES] };
}

/**
 * Where every Proposal comes from today, the Owner's own import: no Tool lets
 * an agent hand one in yet, so there is none to compare with. REP-0004's PR 2
 * reads both from the rows instead (D-465).
 */
export const IMPORTED: OriginWire = { made_by: "import", agents: [] };

/** What a stored Proposal needs beside it: the linked Lessons' Records, and its own Themes and Source label, to compare the others with. */
export type Linked = { readonly ok: true; readonly records: string[]; readonly themes: readonly string[]; readonly label: string };

/** The stored Records of the Lessons a stored Proposal links to (the Owner sees every Audience), for the core's flag, its Themes and its Source label. */
export async function linkedRecords(ctx: ToolContext, stored: string, audiences: Audiences): Promise<Linked | { ok: false; out: ToolOutcome }> {
  const view = proposalView(stored, ctx.environment);
  if (!view.ok) return { ok: false, out: failure(view.error) };
  const { supersedes, themes, source_label: label } = view.value.proposal.text;
  const ids = supersedes.map((s) => s.id);
  return { ok: true, records: await ctx.store.records(ids, audiences), themes, label };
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
