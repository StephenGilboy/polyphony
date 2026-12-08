// The __Motif__ Motif's Tool manifest. TODO: list its Tools, each with a
// description, an input schema and the Scope it needs. The Contract version
// is a parameter, so the domain needs no WASM value.
import type { ToolManifest } from "@polyphony/counterpoint";

export const MOTIF = "__motif__";

export function __motif__Manifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: [
      {
        name: "__motif__.todo",
        description: "TODO: what this Tool does.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "__motif__:read",
      },
    ],
  };
}
