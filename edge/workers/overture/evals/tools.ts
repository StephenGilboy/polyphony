// The Tools production's public chat is offered: picked by Counterpoint from
// the manifests of the Motifs Cadence binds there, and shaped by Cadence's
// own mcpTools. Needs Counterpoint's WASM (wasm-hooks.ts).
import { CONTRACT_VERSION, chatModelScopes, visibleTools } from "@polyphony/counterpoint";
import { tonicManifest } from "../../../packages/tonic/src/domain/manifest.ts";
import { mcpTools } from "../../cadence/src/domain/listing.ts";
import { fugueManifest } from "../../motif-fugue/src/domain/manifest.ts";
import { repertoireManifest } from "../../motif-repertoire/src/domain/manifest.ts";
import type { McpTool } from "../src/domain/chat/loop.ts";
import { boundMotifs } from "./motifs.ts";

const MANIFESTS = { MOTIF_FUGUE: fugueManifest, MOTIF_REPERTOIRE: repertoireManifest, MOTIF_TONIC: tonicManifest };
const KNOWN = Object.keys(MANIFESTS) as (keyof typeof MANIFESTS)[];

export function productionTools(cadenceConfig: string): readonly McpTool[] {
  const manifests = boundMotifs(cadenceConfig, KNOWN).map((b) => JSON.stringify(MANIFESTS[b](CONTRACT_VERSION)));
  const scopes = chatModelScopes();
  if (!scopes.ok) throw new Error(`the chat's Scopes: ${scopes.error.type}`);
  const visible = visibleTools(manifests, scopes.value.join(" "));
  if (!visible.ok) throw new Error(`the chat's Tools: ${visible.error.type}`);
  if (visible.value.length === 0) throw new Error("the chat is offered no Tool");
  return mcpTools(visible.value);
}
