// The Antiphon Motif's Tool manifest (ANT-0003): three Tools, each needing
// antiphon:send. The Owner's Tools (ANT-0006) are not here, so Counterpoint's
// authorizeCall refuses them whatever Scope a caller holds. No argument can
// name a Subject or a Message reference: the sender is only ever the
// claims' Subject. The Contract version is a parameter, so the domain needs
// no WASM value.
import type { ToolManifest } from "@polyphony/counterpoint";

export const MOTIF = "antiphon";
export const SEND_SCOPE = "antiphon:send";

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
      },
      {
        name: "antiphon.send",
        description: "Send a complete Message. A person reads every Message; the answer is its reference.",
        input_schema: MESSAGE_SCHEMA,
        required_scope: SEND_SCOPE,
      },
      {
        name: "antiphon.my_messages",
        description: "The Messages you have sent: each one's reference, when it was sent and whether it has been read.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: SEND_SCOPE,
      },
    ],
  };
}
