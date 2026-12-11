// Tonic's Tool manifest (TON-0001, TON-0004): seven read-only Tools under tonic:read,
// built from code. The Contract version is a parameter, so the domain needs
// no WASM value. Descriptions describe data; none addresses a model.
import type { ToolAnnotations, ToolManifest, ToolSpec } from "@polyphony/counterpoint";
import { MAX_AREA, MAX_SINCE_YEAR, MIN_SINCE_YEAR } from "./args.ts";
import { MAX_RESULTS } from "./search/rank.ts";
import { MAX_QUERY, MAX_QUERY_WORDS } from "./search/tokenise.ts";
import { MOTIF, SCOPE, TONIC_TOOLS, type TonicTool } from "./tools.ts";

/** Every Tool only reads the published document. */
export const ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const NO_ARGS = { type: "object", properties: {}, additionalProperties: false };

const DESCRIPTIONS: Readonly<Record<TonicTool, string>> = {
  "tonic.profile": "The Owner's name, headline, summary, region and public links, each item with its sources.",
  "tonic.work_history": "The Owner's published roles, newest first, each with its sources. Optionally only roles that ended in or after since_year.",
  "tonic.skills": "The Owner's skill groups, each with its sources. Optionally only the group for one area.",
  "tonic.projects": "The Owner's published projects, each with its links and sources.",
  "tonic.review_findings": "What agent reviews of the Owner's private work found, each with its review sources.",
  "tonic.contact": "Public links for contacting the Owner.",
  "tonic.search": `The Owner's published items whose text contains the query's words, most words matched first, at most ${MAX_RESULTS}, each with its section and sources. Matching is by whole words, ignoring case and accents; common English function words are ignored. The query is at most ${MAX_QUERY} characters and ${MAX_QUERY_WORDS} words.`,
};

function inputSchema(tool: TonicTool): ToolSpec["input_schema"] {
  if (tool === "tonic.work_history") {
    return {
      type: "object",
      properties: { since_year: { type: "integer", minimum: MIN_SINCE_YEAR, maximum: MAX_SINCE_YEAR } },
      additionalProperties: false,
    };
  }
  if (tool === "tonic.skills") {
    return { type: "object", properties: { area: { type: "string", maxLength: MAX_AREA } }, additionalProperties: false };
  }
  if (tool === "tonic.search") {
    return {
      type: "object",
      properties: { query: { type: "string", minLength: 1, maxLength: MAX_QUERY } },
      required: ["query"],
      additionalProperties: false,
    };
  }
  return NO_ARGS;
}

export function tonicManifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: TONIC_TOOLS.map((name) => ({
      name,
      description: DESCRIPTIONS[name],
      input_schema: inputSchema(name),
      required_scope: SCOPE,
      annotations: { ...ANNOTATIONS },
    })),
  };
}
