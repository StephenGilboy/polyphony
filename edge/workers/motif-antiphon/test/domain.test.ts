// The Antiphon Motif's pure domain (ANT-0003): the manifest, the argument
// shape and the refusal words (D-32 scenarios, D-123).
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import schedule from "../../../../crates/antiphon-core/data/retention.json" with { type: "json" };
import { parseArgs } from "../src/domain/args.ts";
import { antiphonManifest } from "../src/domain/manifest.ts";
import { isPublicTool } from "../src/domain/owner.ts";
import { type Form, explainProblems } from "../src/domain/words.ts";

describe("the Tool manifest is built in the domain from code", () => {
  const m = antiphonManifest(CONTRACT_VERSION);

  it("lists the public Tools on antiphon:send and the Owner's on the Private Scopes, and Counterpoint accepts it", () => {
    expect(m.motif).toBe("antiphon");
    expect(m.tools.map((t) => [t.name, t.required_scope])).toEqual([
      ["antiphon.intake", "antiphon:send"],
      ["antiphon.send", "antiphon:send"],
      ["antiphon.my_messages", "antiphon:send"],
      ["antiphon.inbox", "antiphon:read_private"],
      ["antiphon.message", "antiphon:read_private"],
      ["antiphon.senders", "antiphon:read_private"],
      ["antiphon.triage_set", "antiphon:write"],
      ["antiphon.state_set", "antiphon:write"],
      ["antiphon.sender_set", "antiphon:write"],
      ["antiphon.vocabulary", "antiphon:read_private"],
      ["antiphon.vocabulary_set", "antiphon:write"],
    ]);
    expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
  });

  it("marks what only reads readOnly, what publishes destructive, and nothing openWorld (FU-882, D-446)", () => {
    const having = (hint: "readOnlyHint" | "destructiveHint") => m.tools.filter((t) => t.annotations?.[hint] === true).map((t) => t.name);
    expect(having("readOnlyHint")).toEqual(["antiphon.intake", "antiphon.my_messages", "antiphon.inbox", "antiphon.message", "antiphon.senders", "antiphon.vocabulary"]);
    expect(having("destructiveHint")).toEqual(["antiphon.sender_set", "antiphon.vocabulary_set"]);
    expect(m.tools.map((t) => t.annotations?.openWorldHint)).toEqual(m.tools.map(() => false));
  });

  it("says that antiphon.vocabulary_set publishes, at once, what anyone can read (D-446)", () => {
    expect(m.tools.find((t) => t.name === "antiphon.vocabulary_set")?.description).toMatch(/Publishes .* at once.*Anyone can read .* nothing private/);
  });

  it("says that a Blocked sender's Messages aren't kept, and when a Message corrected to Spam or handled is deleted (D-444, D-448)", () => {
    const says = (name: string) => m.tools.find((t) => t.name === name)?.description;
    expect(says("antiphon.sender_set")).toMatch(/Blocked sender .* isn't kept/);
    expect(says("antiphon.triage_set")).toContain(`corrected to Spam is deleted after ${schedule.spam_days} days, or on the date it already had if that is sooner`);
    expect(says("antiphon.state_set")).toContain(`deleted ${schedule.handled_days} days after it was handled, or sooner if it is Spam`);
  });

  it("gives no Tool an argument that names a Subject or a sender, and no public Tool one that names a Message reference", () => {
    for (const t of m.tools) {
      const props = Object.keys((t.input_schema as { properties: object }).properties);
      expect(props.filter((p) => /subject|sender/.test(p) || (isPublicTool(t.name) && /reference|ref$/.test(p)))).toEqual([]);
    }
    expect(m.tools[2]?.input_schema).toEqual({ type: "object", properties: {}, additionalProperties: false });
  });
});

describe("arguments", () => {
  it("pass a Message's text to the core unchanged, with its Category", () => {
    const text = '{"category":"speaking", "request":"1e3"}';
    expect(parseArgs("antiphon.intake", text)).toEqual({ ok: true, value: { tool: "antiphon.intake", text, category: "speaking", keys: 2 } });
  });

  it("refuse a nested object, a non-object and any key to my_messages", () => {
    expect(parseArgs("antiphon.send", '{"request":"hi","subject":{"id":"x"}}').ok).toBe(false);
    expect(parseArgs("antiphon.send", "[]").ok).toBe(false);
    expect(parseArgs("antiphon.my_messages", '{"subject":"x"}').ok).toBe(false);
    expect(parseArgs("antiphon.my_messages", "{}").ok).toBe(true);
    expect(parseArgs("antiphon.other", "{}").ok).toBe(false);
  });
});

describe("a refused answer names the Field by its label and says what is accepted (D-123)", () => {
  const form: Form = {
    fields: [
      { id: "format", label: "Format", kind: "choice", options: [{ label: "In person" }, { label: "Online" }] },
      { id: "fee", label: "Fee", kind: "money_range", min: 0, max: 10000 },
      { id: "date", label: "Date", kind: "date" },
    ],
  };

  it("for a Field, a money range's part and a Message key", () => {
    const words = explainProblems(
      [
        { path: "$.format", rule: "unknown_option" },
        { path: "$.fee.to", rule: "out_of_range" },
        { path: "$.date", rule: "invalid_date" },
        { path: "$.reply_to", rule: "invalid_reply_contact" },
      ],
      form,
    );
    expect(words.split("\n")).toEqual([
      "The Message was not accepted. Nothing was stored.",
      "Format is not one of the options: give one of: In person, Online.",
      "Fee (to) is out of range: give an amount from 0 to 10000, as from, to and currency.",
      "Date is not a real date: give a date as YYYY-MM-DD.",
      "How to reply is neither an email address nor an https link: give an email address or an https link.",
    ]);
  });

  it("never echoes a key the form doesn't define, nor a sample", () => {
    const words = explainProblems([{ path: "$.subject_override", rule: "unknown_field", sample: "SECRET" } as never], form);
    expect(words).not.toContain("subject_override");
    expect(words).not.toContain("SECRET");
    expect(words).toContain("An answer is not a question on this form");
  });
});
