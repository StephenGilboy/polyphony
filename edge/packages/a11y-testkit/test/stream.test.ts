// ACC-0003 (acceptance 5, plan Approach 4): a live chat stream as each
// reader's listener hears it, counted against D-122's expectation: Answering
// first, each Tool line and paragraph exactly once, Answer complete last.
// VoiceOver's listener sees only changes of its last phrase, so a phrase said
// twice back to back is one entry there; NVDA's relay listener sees every
// speak event.
import { describe, expect, it } from "vitest";
import { findingKey } from "../src/findings.ts";
import { ChangeList, checkStream, type Heard } from "../src/stream.ts";

const EXPECT = ["Answering", "Looked up the profile", "The first paragraph.", "The second paragraph.", "Answer complete"];
const where = { reader: "voiceover", page: "/chat", mode: "voiceover" } as const;
const at = (texts: readonly string[]): Heard[] => texts.map((text, i) => ({ at: i * 1000, text }));
const keys = (texts: readonly string[], o = { timedOut: false }, w: { reader: "voiceover" | "nvda" | "virtual"; page: string; mode: string } = where) => checkStream(at(texts), EXPECT, w, o).map(findingKey);

describe("checkStream", () => {
  it("given each expected phrase once, in order, then nothing is found, whatever the case and the punctuation a reader adds", () => {
    expect(keys(["answering", "Looked up the profile.", "The first paragraph", "The second paragraph.", "Answer complete"])).toEqual([]);
  });

  it("given VoiceOver's change list A, B, A, then A counts twice (heard again after something else)", () => {
    expect(keys(["Answering", "Looked up the profile", "The first paragraph.", "Looked up the profile", "The second paragraph.", "Answer complete"])).toEqual(["sr:announce-count on /chat at Looked up the profile"]);
  });

  it("given NVDA's event list with A, A back to back, then A counts twice", () => {
    expect(keys(["Answering", "Looked up the profile", "The first paragraph.", "The first paragraph.", "The second paragraph.", "Answer complete"], { timedOut: false }, { reader: "nvda", page: "/chat", mode: "nvda" })).toEqual(["sr:announce-count on /chat at The first paragraph."]);
  });

  it("given a phrase never heard, then it is sr:announce-count with \"not heard\"", () => {
    const f = checkStream(at(["Answering", "Looked up the profile", "The second paragraph.", "Answer complete"]), EXPECT, where, { timedOut: false });
    expect(f.map(findingKey)).toEqual(["sr:announce-count on /chat at The first paragraph."]);
    expect(f[0]?.message).toMatch(/not heard/);
  });

  it("given phrases first heard out of order, then sr:announce-order", () => {
    expect(keys(["Answering", "The first paragraph.", "Looked up the profile", "The second paragraph.", "Answer complete"])).toEqual(["sr:announce-order on /chat at Looked up the profile"]);
  });

  it("given growing fragments of a paragraph, then each matches nothing expected and is sr:announce-unexpected", () => {
    expect(keys(["Answering", "Looked up the profile", "The", "The first", "The first paragraph.", "The second paragraph.", "Answer complete"])).toEqual([
      "sr:announce-unexpected on /chat at The",
      "sr:announce-unexpected on /chat at The first",
    ]);
  });

  // VoiceOver speaks a usage hint for the item in its cursor after a pause
  // (here the question box, focused before Enter), so it can land inside the
  // capture. Only the exact hint sentences VoiceOver uses are its own chrome.
  const HINT = "You are currently on a text field. To enter text in this field, type.";

  it("given VoiceOver's usage hint for the focused text field as a whole phrase in the stream, then it is VoiceOver's own and not a finding", () => {
    expect(keys([HINT, "Answering", "Looked up the profile", "The first paragraph.", "The second paragraph.", "Answer complete"])).toEqual([]);
    expect(keys(["Answering", "Looked up the profile", HINT, "The first paragraph.", "The second paragraph.", "Answer complete"])).toEqual([]);
  });

  it("given the hint sentence heard by NVDA, which says no such hints, then it is sr:announce-unexpected", () => {
    expect(keys([HINT, "Answering", "Looked up the profile", "The first paragraph.", "The second paragraph.", "Answer complete"], { timedOut: false }, { reader: "nvda", page: "/chat", mode: "nvda" })).toEqual([`sr:announce-unexpected on /chat at ${HINT}`]);
  });

  it("given page speech joined to the hint, or another hint-like sentence, then each is still sr:announce-unexpected (only the exact sentence is dropped)", () => {
    const joined = `${HINT} The first paragraph.`;
    const other = "You are currently on a button. To click this button, press Control-Option-Space.";
    const partial = "You are currently on a text field.";
    expect(keys(["Answering", "Looked up the profile", joined, "The first paragraph.", other, partial, "The second paragraph.", "Answer complete"])).toEqual([
      `sr:announce-unexpected on /chat at ${joined}`,
      `sr:announce-unexpected on /chat at ${other}`,
      `sr:announce-unexpected on /chat at ${partial}`,
    ]);
  });

  it("given a dropped hint and a finding, then the finding's heard list still shows the hint", () => {
    const [f] = checkStream(at([HINT, "Answering"]), ["Answering", "Answer complete"], where, { timedOut: false });
    expect(f?.message).toContain(`0 ms: ${HINT}`);
  });

  it("given a stream still going after 120 s, then sr:stream-timeout, and what was heard is still counted", () => {
    expect(keys(["Answering", "Looked up the profile"], { timedOut: true })).toEqual([
      "sr:stream-timeout on /chat at stream",
      "sr:announce-count on /chat at The first paragraph.",
      "sr:announce-count on /chat at The second paragraph.",
      "sr:announce-count on /chat at Answer complete",
    ]);
  });

  it("given each finding, then it names the reader and lists the phrases heard with their times", () => {
    const [f] = checkStream(at(["Answering"]), ["Answering", "Answer complete"], where, { timedOut: false });
    expect(f?.message).toMatch(/VoiceOver/);
    expect(f?.message).toMatch(/0 ms: Answering/);
  });
});

describe("VoiceOver's change list", () => {
  it("given the same last phrase read again and again, then it is one entry, and a change is one more", () => {
    const list = new ChangeList();
    for (const [t, text] of [[0, "Answering"], [70, "Answering"], [140, "Answering"], [210, "Looked up the profile"], [280, "Looked up the profile"]] as const) list.push(text, t);
    expect(list.heard).toEqual([
      { at: 0, text: "Answering" },
      { at: 210, text: "Looked up the profile" },
    ]);
  });

  it("given a back-to-back repeat of a phrase, then the change list can't show it (the stated VoiceOver limit)", () => {
    const list = new ChangeList();
    list.push("The first paragraph.", 0);
    list.push("The first paragraph.", 1500);
    expect(list.heard).toHaveLength(1);
  });

  it("given a baseline phrase read before Enter, then it is discarded, and a phrase holding a newline survives whole", () => {
    const list = new ChangeList("You are currently on a text field.");
    list.push("You are currently on a text field.", 0);
    list.push("Line one\nline two", 100);
    expect(list.heard).toEqual([{ at: 100, text: "Line one\nline two" }]);
  });
});
