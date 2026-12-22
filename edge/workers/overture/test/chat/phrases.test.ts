// REP-0010 (FU-857, FU-850): every Tool the chat's model may call has a
// phrase, so the page never says "Used a tool" for one of the site's own.
// The Tools come from the Motifs' own manifests and the Scopes from
// Counterpoint, so a Public Tool added later without a phrase fails here.
import { type ToolManifest, chatModelScopes } from "@polyphony/counterpoint";
import { tonicManifest } from "../../../../packages/tonic/src/domain/manifest.ts";
import { antiphonManifest } from "../../../motif-antiphon/src/domain/manifest.ts";
import { echoManifest } from "../../../motif-echo/src/domain/manifest.ts";
import { fugueManifest } from "../../../motif-fugue/src/domain/manifest.ts";
import { repertoireManifest } from "../../../motif-repertoire/src/domain/manifest.ts";
import { describe, expect, it } from "vitest";
import { TOOL_PHRASES, toolPhrase } from "../../src/domain/chat/phrases.ts";
import { COMPONENTS } from "../../src/domain/legal/facts.ts";

const MANIFESTS: readonly ToolManifest[] = [antiphonManifest, echoManifest, fugueManifest, repertoireManifest, tonicManifest].map((m) => m("1.0.0"));

function chatTools(): string[] {
  const scopes = chatModelScopes();
  if (!scopes.ok) throw new Error(scopes.error.type);
  const held: readonly string[] = scopes.value;
  return MANIFESTS.flatMap((m) => m.tools.filter((t) => held.includes(t.required_scope)).map((t) => t.name)).sort();
}

describe("given every Motif's manifest and the chat model's Scopes", () => {
  it("then this test reads the manifest of every Motif the site has", () => {
    const motifs = COMPONENTS.filter((c) => c.startsWith("motif-")).map((c) => c.slice("motif-".length));
    expect(MANIFESTS.map((m) => m.motif).sort()).toEqual(motifs.sort());
  });

  it("then every Tool the chat may call has a phrase, and no phrase is kept for a Tool it may not call", () => {
    expect(chatTools()).toEqual(Object.keys(TOOL_PHRASES).sort());
  });

  it("then the lessons library's Tools and a Fugue Page are named in plain words", () => {
    expect(["repertoire.themes", "repertoire.search", "repertoire.read", "fugue.page"].map((t) => toolPhrase(t, "Example Owner"))).toEqual([
      "Looked up the lessons library's themes",
      "Searched Example Owner's lessons",
      "Read a lesson",
      "Read a page",
    ]);
  });
});
