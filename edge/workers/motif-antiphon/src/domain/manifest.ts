// The Antiphon Motif's Tool manifest: three public Tools (ANT-0003), each
// needing antiphon:send, and the Owner's (ANT-0006), on the Private Scopes.
// Those also need the Owner's Subject (owner.ts). No argument can name a
// Subject, and no public Tool's can name a Message reference: the sender is
// only ever the claims' Subject. The Contract version is a parameter, so the domain needs
// no WASM value.
import type { ToolAnnotations, ToolManifest } from "@polyphony/counterpoint";
import { TOOL_VOCABULARY, TOOL_VOCABULARY_SET } from "./owner.ts";

export const MOTIF = "antiphon";
export const SEND_SCOPE = "antiphon:send";
export const READ_PRIVATE_SCOPE = "antiphon:read_private";
export const WRITE_SCOPE = "antiphon:write";

// Hints to the client, never a guard: every rule here holds without them.
const READS: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const SENDS: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const PUBLISHES: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

// A Message as the sender writes it: the six Message keys, then one answer
// per Field of the chosen Category's Intake form, by the Field's id (a money
// range as `<id>.from`, `<id>.to`, `<id>.currency`). The Fields are the
// Owner's data (D-100), so the schema can't list them; antiphon-core closes
// the object per Category: any other key is refused (UnknownField).
const MESSAGE_SCHEMA = {
  type: "object",
  properties: {
    category: { type: "string", description: "The Category's id, from antiphon.intake." },
    request: { type: "string", description: "What you want, in your own words." },
    name: { type: "string", description: "Your name, as you want it shown." },
    organisation: { type: "string", description: "Your organisation, if any." },
    role: { type: "string", description: "Your role there, if any." },
    reply_to: { type: "string", description: "How to reply: an email address or an https link." },
  },
  additionalProperties: { type: ["string", "number", "boolean", "array"], items: { type: "string" } },
};

export function antiphonManifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: [
      {
        name: "antiphon.intake",
        description:
          "Check a Message before sending it. With no category, lists the Categories; with one, gives its form and what is still missing. Stores nothing.",
        input_schema: MESSAGE_SCHEMA,
        required_scope: SEND_SCOPE,
        annotations: READS,
      },
      {
        name: "antiphon.send",
        description: "Send a complete Message. A person reads every Message; the answer is its reference.",
        input_schema: MESSAGE_SCHEMA,
        required_scope: SEND_SCOPE,
        annotations: SENDS,
      },
      {
        name: "antiphon.my_messages",
        description: "The Messages you have sent: each one's reference, when it was sent and whether it has been read.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: SEND_SCOPE,
        annotations: READS,
      },
      {
        name: TOOL_VOCABULARY,
        description:
          "Owner only. The contact form's Categories, forms, Closing lines, Fit hints and Tags, with their revision, when it was set and through which Grant. Give an old revision to see that version.",
        input_schema: {
          type: "object",
          properties: { revision: { type: "integer", minimum: 1, description: "An old revision. Leave it out for the current one." } },
          additionalProperties: false,
        },
        required_scope: READ_PRIVATE_SCOPE,
        annotations: READS,
      },
      {
        name: TOOL_VOCABULARY_SET,
        description:
          "Owner only. Publishes a new version of the contact form at once; there is no draft step. Anyone can read its Category labels, Closing lines, and each Field's id, label, help, options and limits, so it must hold nothing private. The answer lists every public wording that changed, old and new; a change of order alone isn't listed. A refused document lists each finding by path and rule and stores nothing. To undo, set an old revision's document again.",
        input_schema: {
          type: "object",
          properties: {
            vocabulary: { type: "object", description: "The whole document, as antiphon.vocabulary answers it: categories and tags." },
            replaces: { type: "integer", minimum: 0, description: "The revision it replaces, from antiphon.vocabulary: 0 when none is set." },
          },
          required: ["vocabulary", "replaces"],
          additionalProperties: false,
        },
        required_scope: WRITE_SCOPE,
        annotations: PUBLISHES,
      },
    ],
  };
}
