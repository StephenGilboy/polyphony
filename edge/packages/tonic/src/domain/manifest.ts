// Tonic's Tool manifest (TON-0001, TON-0004): seven read-only Tools under
// tonic:read, then the Owner's Tools under tonic:write (TON-0007), built from code. The Contract version is a parameter, so the domain needs
// no WASM value. Descriptions describe data; none addresses a model.
import type { ToolAnnotations, ToolManifest, ToolSpec } from "@polyphony/counterpoint";
import { MAX_AREA, MAX_SINCE_YEAR, MIN_SINCE_YEAR } from "./args.ts";
import { MAX_RESULTS } from "./search/rank.ts";
import { MAX_QUERY, MAX_QUERY_WORDS } from "./search/tokenise.ts";
import { MOTIF, OWNER_TOOLS, type OwnerTool, SCOPE, TONIC_TOOLS, type TonicTool, WRITE_SCOPE } from "./tools.ts";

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

const OWNER_DESCRIPTIONS: Readonly<Record<OwnerTool, string>> = {
  "tonic.draft_profile":
    "Stores a whole Profile document as the one unpublished draft, after the Profile parser and the secret-pattern check accept it. Answers the draft's version and the per-section diff against the current version, or each finding by path and rule.",
  "tonic.show_draft": "The unpublished draft document, its version and the per-section diff against the current version.",
  "tonic.profile_versions": "The stored Profile versions, newest first, the current one marked, each with its signing key id.",
  "tonic.publish_profile":
    "Signs the draft's version (or a stored version) with Tonic's key and makes it current, after checking its bytes again. replaces is the version expected to be current now, null when none is published.",
  "tonic.rollback_profile": "Makes an earlier stored version current again. replaces is the version expected to be current now.",
  "tonic.withdraw_version": "Deletes a stored version that is not current.",
};

const VERSION = { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" };
const MOVE_SCHEMA = { type: "object", properties: { version: VERSION, replaces: { anyOf: [VERSION, { type: "null" }] } }, required: ["version", "replaces"], additionalProperties: false };

/** Draft, publish and rollback change what is stored or served, and can be undone; withdraw deletes. The other two read. */
const WRITE_ANNOTATIONS: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DELETE_ANNOTATIONS: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

function ownerSchema(name: OwnerTool): ToolSpec["input_schema"] {
  switch (name) {
    case "tonic.draft_profile":
      return { type: "object", properties: { document: { type: "object" } }, required: ["document"], additionalProperties: false };
    case "tonic.publish_profile":
    case "tonic.rollback_profile":
      return MOVE_SCHEMA;
    case "tonic.withdraw_version":
      return { type: "object", properties: { version: VERSION }, required: ["version"], additionalProperties: false };
    default:
      return NO_ARGS;
  }
}

function ownerAnnotations(name: OwnerTool): ToolAnnotations {
  if (name === "tonic.withdraw_version") return DELETE_ANNOTATIONS;
  return name === "tonic.show_draft" || name === "tonic.profile_versions" ? ANNOTATIONS : WRITE_ANNOTATIONS;
}

function ownerSpec(name: OwnerTool): ToolSpec {
  return { name, description: OWNER_DESCRIPTIONS[name], input_schema: ownerSchema(name), required_scope: WRITE_SCOPE, annotations: { ...ownerAnnotations(name) } };
}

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
    tools: [
      ...TONIC_TOOLS.map((name): ToolSpec => ({
      name,
      description: DESCRIPTIONS[name],
      input_schema: inputSchema(name),
      required_scope: SCOPE,
      annotations: { ...ANNOTATIONS },
    })),
      ...OWNER_TOOLS.map(ownerSpec),
    ],
  };
}
