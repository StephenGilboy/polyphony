// The Fugue Motif's Tool manifest (FUG-0003): three reading Tools, each
// needing only `fugue:read`, each with an input schema that refuses any
// other member. The Contract version is a parameter, so the domain needs no
// WASM value.
import type { ToolManifest } from "@polyphony/counterpoint";

export const MOTIF = "fugue";

export const TOOL_LATEST = "fugue.latest";
export const TOOL_SEARCH = "fugue.search";
export const TOOL_READ = "fugue.read";

export function fugueManifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: [
      {
        name: TOOL_LATEST,
        description:
          "The newest published Posts and Notes, newest first, with a cursor. Pass the cursor next time to get only what is new since; without one, the newest page.",
        input_schema: {
          type: "object",
          properties: { cursor: { type: "string", description: "The cursor from the last answer, to get only newer items." } },
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
      {
        name: TOOL_SEARCH,
        description: "Published Posts and Notes that contain the given words, best match first. Each word is matched as written; nothing in it is an operator.",
        input_schema: {
          type: "object",
          properties: { words: { type: "string", description: "The words to look for." } },
          required: ["words"],
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
      {
        name: TOOL_READ,
        description: "One published Post, by its slug: its Blocks, its Poll and Reaction tallies, its featured Responses, and how to answer it.",
        input_schema: {
          type: "object",
          properties: { slug: { type: "string", description: "The Post's slug, as fugue.latest or fugue.search gave it." } },
          required: ["slug"],
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
    ],
  };
}
