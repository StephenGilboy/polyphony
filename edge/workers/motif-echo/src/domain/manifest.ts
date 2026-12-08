// Echo's Tool manifest (MOT-0001): two Tools, both under echo:read. The
// Contract version is a parameter, so the domain needs no WASM value.
import type { ToolManifest } from "@polyphony/counterpoint";

export const MOTIF = "echo";

export function echoManifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: [
      {
        name: "echo.hello",
        description: "Says Hello, World!",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "echo:read",
      },
      {
        name: "echo.say",
        description: "Says your text back to you. Try Marco, or ping.",
        input_schema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
          additionalProperties: false,
        },
        required_scope: "echo:read",
      },
    ],
  };
}
