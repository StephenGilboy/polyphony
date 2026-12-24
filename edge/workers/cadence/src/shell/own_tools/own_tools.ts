// Cadence's own Tools on /mcp (CAD-0008, D-61): listed beside the Motifs'
// and answered from this isolate's registry snapshot, with no binding, no
// claims and no Motif contacted. Who may see or call one is Counterpoint's
// (OwnTools), by the same rules as a Motif's Tool. PublicChat uses none of
// this: the chat reaches Motifs only.
import { CONTRACT_VERSION, type CallContext, type CallGate, type HealthPolicy, type OwnTools, type Registry, type Result, type ToolSpec, checkOwnCall, motifStatusFor, ownToolsVisible, parseOwnTools, visibleToolsAvailable } from "@polyphony/counterpoint";
import { MOTIFS_TOOL, ownManifest } from "../../domain/own_tools/manifest.ts";
import { statusAnswer } from "../../domain/own_tools/status.ts";

let parsed: Result<OwnTools> | undefined;

/** The manifest, once Counterpoint accepted it; read once per isolate. */
function own(): Result<OwnTools> {
  parsed ??= parseOwnTools(JSON.stringify(ownManifest(CONTRACT_VERSION)));
  return parsed;
}

/** Every Tool a token holding `scopes` is listed: Cadence's own, and the routable Motifs' (mcpTools puts them in name order). */
export function listedTools(manifests: readonly string[], registry: Registry, scopes: string): Result<ToolSpec[]> {
  const o = own();
  if (!o.ok) return o;
  const mine = ownToolsVisible(o.value, scopes);
  if (!mine.ok) return mine;
  const theirs = visibleToolsAvailable(manifests, registry, scopes);
  return theirs.ok ? { ok: true, value: [...mine.value, ...theirs.value] } : theirs;
}

/** The text a call of Cadence's own Tool answers, or why it is refused; null when `toolName` isn't Cadence's own, so the Motifs' check decides. */
export function ownAnswer(ctx: CallContext, toolName: string, now: number, gate: CallGate, policy: HealthPolicy, manifests: readonly string[]): Result<string> | null {
  const o = own();
  if (!o.ok) return o;
  const allowed = checkOwnCall(o.value, ctx, toolName, now, gate, policy);
  if (!allowed.ok) return allowed;
  if (allowed.value === null) return null;
  // The check refuses without a snapshot, and the manifest holds one Tool; anything else is a fault, never an empty answer.
  if (gate.snapshot === undefined || allowed.value.name !== MOTIFS_TOOL) throw new Error("own tool without an answer");
  const list = motifStatusFor(gate.snapshot.registry, manifests, ctx.token_scopes);
  return list.ok ? { ok: true, value: statusAnswer(list.value, ctx.token_scopes) } : list;
}
