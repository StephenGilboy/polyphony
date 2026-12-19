// The Antiphon Motif's pure domain (ANT-0003): the manifest, the argument
// shape and the refusal words (D-32 scenarios, D-123).
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/domain/args.ts";
import { antiphonManifest } from "../src/domain/manifest.ts";
import { type Form, explainProblems } from "../src/domain/words.ts";

describe("the Tool manifest is built in the domain from code", () => {
  const m = antiphonManifest(CONTRACT_VERSION);

  it("lists antiphon.intake, antiphon.send and antiphon.my_messages, each requiring antiphon:send, and Counterpoint accepts it", () => {
    expect(m.motif).toBe("antiphon");
    expect(m.tools.map((t) => [t.name, t.required_scope])).toEqual([
      ["antiphon.intake", "antiphon:send"],
      ["antiphon.send", "antiphon:send"],
      ["antiphon.my_messages", "antiphon:send"],
    ]);
    expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
  });

  it("gives no Tool an argument that names a Subject, a sender or a Message reference", () => {
    for (const t of m.tools) {
      const props = Object.keys((t.input_schema as { properties: object }).properties);
      expect(props.filter((p) => /subject|sender|reference|ref$/.test(p))).toEqual([]);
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
