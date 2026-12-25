// Cadence's own Tool manifest (CAD-0008, D-61): the Tools Cadence answers
// itself, under the reserved Motif `cadence`. There is one, and it only
// reads: Disable and Enable are the Owner's command, never a Tool (D-433).
// The Contract version is a parameter, so the domain needs no WASM value.
import type { ToolManifest } from "@polyphony/counterpoint";

export const OWN_MOTIF = "cadence";
export const MOTIFS_TOOL = "cadence.motifs";

export function ownManifest(contract: string): ToolManifest {
  return {
    motif: OWN_MOTIF,
    contract,
    tools: [
      {
        name: MOTIFS_TOOL,
        description: "Shows which Motifs (the services behind these tools) this connection can use, whether each is up, and when that last changed.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "cadence:read",
      },
    ],
  };
}
