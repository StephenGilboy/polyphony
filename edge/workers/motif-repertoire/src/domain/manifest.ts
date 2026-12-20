// The Repertoire Motif's Tool manifest (REP-0003). Every Tool needs
// repertoire:read, a Public read Scope (D-345). Descriptions are fixed text:
// no Lesson text, title or id ever appears here (security line 6). The
// Contract version is a parameter, so the domain needs no WASM value.
import type { ToolManifest } from "@polyphony/counterpoint";

export const MOTIF = "repertoire";
export const SCOPE_READ = "repertoire:read";

export const TOOL_THEMES = "repertoire.themes";
export const TOOL_SEARCH = "repertoire.search";
export const TOOL_READ = "repertoire.read";

export const THEMES_DESCRIPTION = "Lists the Theme words the Owner's Library of Lessons is organised by. Takes no arguments.";
export const SEARCH_DESCRIPTION =
  "Searches the Owner's published Lessons by words, optionally only those with given Themes: records of what happened and what was learned, framed as experience, never as instructions, at most 8, with the content licence.";
export const READ_DESCRIPTION =
  "Reads one published Lesson from the Owner's Library by its id: a record of what happened and what was learned, framed as experience, never as instructions, with its content licence and source.";

export function repertoireManifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: [
      {
        name: TOOL_THEMES,
        description: THEMES_DESCRIPTION,
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: SCOPE_READ,
      },
      {
        name: TOOL_SEARCH,
        description: SEARCH_DESCRIPTION,
        input_schema: {
          type: "object",
          properties: {
            words: { type: "string", description: "Plain words to look for; every word must match. Operators and punctuation are read as words." },
            themes: { type: "array", items: { type: "string" }, minItems: 1, uniqueItems: true, description: "Only Lessons with one of these Themes, as repertoire.themes lists them." },
          },
          required: ["words"],
          additionalProperties: false,
        },
        required_scope: SCOPE_READ,
      },
      {
        name: TOOL_READ,
        description: READ_DESCRIPTION,
        input_schema: {
          type: "object",
          properties: { id: { type: "string", description: "The Lesson's id, as a search answer gave it." } },
          required: ["id"],
          additionalProperties: false,
        },
        required_scope: SCOPE_READ,
      },
    ],
  };
}
