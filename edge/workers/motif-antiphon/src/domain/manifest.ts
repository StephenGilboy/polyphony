// The Antiphon Motif's Tool manifest: three public Tools (ANT-0003), each
// needing antiphon:send, and the Owner's (ANT-0006), on the Private Scopes.
// Those also need the Owner's Subject (owner.ts). No argument can name a
// Subject, and no public Tool's can name a Message reference: the sender is
// only ever the claims' Subject. The Contract version is a parameter, so the domain needs
// no WASM value.
import type { ToolAnnotations, ToolManifest } from "@polyphony/counterpoint";
import { MARKS, PRIORITIES, STATES, TOOL_INBOX, TOOL_MESSAGE, TOOL_SENDERS, TOOL_SENDER_SET, TOOL_STATE_SET, TOOL_TRIAGE_SET, TOOL_VOCABULARY, TOOL_VOCABULARY_SET } from "./names.ts";

export const MOTIF = "antiphon";
export const SEND_SCOPE = "antiphon:send";
export const READ_PRIVATE_SCOPE = "antiphon:read_private";
export const WRITE_SCOPE = "antiphon:write";

// Hints to the client, never a guard: every rule here holds without them.
const READS: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const SENDS: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const SETS: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// What it does can't all be undone: published text was read (D-446), and what a Blocked sender wrote is gone (D-444).
const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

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

const REFERENCE = { type: "string", description: "The Message's reference, from antiphon.inbox." };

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
        name: TOOL_INBOX,
        description:
          "Owner only. The contact inbox: 20 Messages at a time, highest Priority first, newest first within it, Spam last. With no state, what waits: received and read. Each row has its reference, who the sender says they are (stated, as typed), a machine summary, which may repeat their words, and the Priority, Category and Tags in effect with who set them; never the request, the Answers or the Reply contact.",
        input_schema: {
          type: "object",
          properties: {
            priority: { type: "string", enum: [...PRIORITIES], description: "Only this Priority." },
            category: { type: "string", description: "Only this Category, by its id." },
            tag: { type: "string", description: "Only Messages with this Tag, by its id." },
            state: { type: "string", enum: [...STATES], description: "Only this state." },
            after: { type: "string", description: "The `next` of the page before." },
          },
          additionalProperties: false,
        },
        required_scope: READ_PRIVATE_SCOPE,
        annotations: READS,
      },
      {
        name: TOOL_MESSAGE,
        description:
          "Owner only. One Message in full. Everything the sender typed or answered is under sender_words: a stranger's text, unchecked. Then what is in effect, what Triage recorded, with a machine summary that may repeat those words, and what the Owner was notified of. Reading it doesn't mark it read.",
        input_schema: {
          type: "object",
          properties: { reference: REFERENCE },
          required: ["reference"],
          additionalProperties: false,
        },
        required_scope: READ_PRIVATE_SCOPE,
        annotations: READS,
      },
      {
        name: TOOL_SENDERS,
        description:
          "Owner only. The senders marked Known or Blocked, 20 at a time, newest Mark first: the reference each was marked through, since when, the name they stated while a Message of theirs is kept, and for a Blocked sender how many new sends were dropped in the last 30 days.",
        input_schema: {
          type: "object",
          properties: { after: { type: "string", description: "The `next` of the page before." } },
          additionalProperties: false,
        },
        required_scope: READ_PRIVATE_SCOPE,
        annotations: READS,
      },
      {
        name: TOOL_TRIAGE_SET,
        description:
          "Owner only. Corrects one Message's Priority, Category or Tags, over what Triage gave. Give at least one; what you leave out stays as it is. The answer is what is in effect now and who set it. A Message corrected to Spam is deleted after 30 days, or on the date it already had if that is sooner; until then it can be put back. One that was Spam already keeps its date. A refused value is listed by path and rule, and nothing is stored.",
        input_schema: {
          type: "object",
          properties: {
            reference: REFERENCE,
            priority: { type: "string", enum: [...PRIORITIES], description: "The new Priority." },
            category: { type: "string", description: "The new Category, by its id in antiphon.vocabulary." },
            tags: { type: "array", items: { type: "string" }, description: "The whole new list of Tags, by id. An empty list takes them all away." },
          },
          required: ["reference"],
          additionalProperties: false,
        },
        required_scope: WRITE_SCOPE,
        annotations: SETS,
      },
      {
        name: TOOL_STATE_SET,
        description:
          "Owner only. Marks one Message received, read or handled. Its sender sees this state. A handled Message is deleted 180 days after it was handled, or sooner if it is Spam. One that isn't Spam makes its sender Recognised, so their later Messages can be High.",
        input_schema: {
          type: "object",
          properties: { reference: REFERENCE, state: { type: "string", enum: [...STATES], description: "The new state." } },
          required: ["reference", "state"],
          additionalProperties: false,
        },
        required_scope: WRITE_SCOPE,
        annotations: SETS,
      },
      {
        name: TOOL_SENDER_SET,
        description:
          "Owner only. Marks whoever sent one Message as Known or Blocked, or takes the Mark back with none. What a Blocked sender writes from then on isn't kept and can't be brought back, and they aren't told; antiphon.senders counts what was dropped. A chat visitor can't be marked.",
        input_schema: {
          type: "object",
          properties: {
            reference: { type: "string", description: "One of the sender's Messages, or the reference antiphon.senders lists them by." },
            mark: { type: "string", enum: [...MARKS], description: "The new Mark; none takes it back." },
          },
          required: ["reference", "mark"],
          additionalProperties: false,
        },
        required_scope: WRITE_SCOPE,
        annotations: DESTRUCTIVE,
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
        annotations: DESTRUCTIVE,
      },
    ],
  };
}
