// ACC-0002, the pure parts: what a screen reader user hears, checked from a
// recording ("Given a page with a live region, when the virtual screen
// reader records it, then a test can assert the exact sequence of
// announcements and how often they come"; the chat lines of D-122).
import { describe, expect, it } from "vitest";
import { checkChat, inOrder, notMoreOftenThan, once, parsePhrase, type Announcement } from "../src/announcements.ts";
import { findingName } from "../src/findings.ts";

const where = { page: "/chat", mode: "chromium light 1280" };
const say = (text: string, at: number, region: string | null = "#status"): Announcement => ({ text, politeness: region === null ? null : "polite", at, region });

const tools = ["Looked up the profile"];
const paragraphs = ["The first paragraph is complete.", "The second paragraph is complete too."];
const good: Announcement[] = [
  say("Answering", 0),
  say("Looked up the profile", 1000),
  say("The first paragraph is complete.", 2000),
  say("The second paragraph is complete too.", 3000),
  say("Answer complete", 4000),
];
const names = (fs: { check: string; rule: string }[]) => fs.map(findingName).sort();

describe("reading a phrase", () => {
  it("given Guidepup's polite and assertive prefixes, then the text and politeness are split", () => {
    expect(parsePhrase("polite: Answering")).toEqual({ politeness: "polite", text: "Answering" });
    expect(parsePhrase("assertive: Try again in a minute")).toEqual({ politeness: "assertive", text: "Try again in a minute" });
    expect(parsePhrase("button, Send")).toEqual({ politeness: null, text: "button, Send" });
  });
});

describe("assertions on a recording", () => {
  it("given a phrase spoken once, then once passes; twice or never, it fails by name", () => {
    expect(once(good, "Answering", where)).toEqual([]);
    expect(names(once([...good, say("Answering", 5000)], "Answering", where))).toEqual(["chat:once"]);
    expect(names(once(good, "Missing", where))).toEqual(["chat:once"]);
  });

  it("given focus phrases, then once counts only live announcements", () => {
    expect(once([...good, say("Answering", 4500, null)], "Answering", where)).toEqual([]);
  });

  it("given phrases in order, then inOrder passes; out of order, it fails", () => {
    expect(inOrder(good, ["Answering", "Answer complete"], where)).toEqual([]);
    expect(names(inOrder(good, ["Answer complete", "Answering"], where))).toEqual(["chat:order"]);
  });

  it("given two announcements 950 ms apart, then notMoreOftenThan one second fails, naming the region of the later one", () => {
    const fs = notMoreOftenThan([say("A", 0), say("B", 950, "#chatter")], 1000, where);
    expect(fs.map((f) => `${findingName(f)} at ${f.selector}`)).toEqual(["chat:too-often at #chatter"]);
  });

  it("given two announcements exactly 1000 ms apart, then notMoreOftenThan one second passes", () => {
    expect(notMoreOftenThan([say("A", 0), say("B", 1000)], 1000, where)).toEqual([]);
  });
});

describe("the chat check (D-122)", () => {
  it("given Answering, the Tool line, each paragraph, Answer complete, a second apart, then nothing is found", () => {
    expect(checkChat(good, { tools, paragraphs }, where)).toEqual([]);
  });

  it("given a chat that announces every token, then it fails as too often and partial, naming the chatter", () => {
    const tokens = ["The", "first", "paragraph", "is", "complete."].map((t, i) => say(t, 1000 + i * 50, "#chatter"));
    const fs = checkChat([good[0] as Announcement, ...tokens, ...good.slice(1)], { tools, paragraphs }, where);
    expect(fs.map((f) => `${findingName(f)} at ${f.selector}`).sort()).toEqual(["chat:partial at #chatter", "chat:too-often at #chatter"]);
  });

  it("given a partial paragraph announced before the whole one, then it fails as partial", () => {
    const rec = [...good.slice(0, 2), say("The first paragraph", 2000), ...good.slice(2).map((a) => ({ ...a, at: a.at + 1000 }))];
    expect(names(checkChat(rec, { tools, paragraphs }, where))).toEqual(["chat:partial"]);
  });

  it("given a paragraph announced twice, then it fails as paragraph", () => {
    const rec = [...good.slice(0, 3), say("The first paragraph is complete.", 3000), ...good.slice(3).map((a) => ({ ...a, at: a.at + 1000 }))];
    expect(names(checkChat(rec, { tools, paragraphs }, where))).toEqual(["chat:paragraph"]);
  });

  it("given Answering twice, then it fails as answering", () => {
    expect(names(checkChat([...good.slice(0, 4), say("Answering", 4000), say("Answer complete", 5000)], { tools, paragraphs }, where))).toEqual(["chat:answering"]);
  });

  it("given no Answer complete, then it fails as complete", () => {
    expect(names(checkChat(good.slice(0, 4), { tools, paragraphs }, where))).toEqual(["chat:complete"]);
  });

  it("given a stray announcement, then it fails as unexpected, naming its region", () => {
    const fs = checkChat([...good, say("Thinking hard", 5000, "#other")], { tools, paragraphs }, where);
    expect(fs.map((f) => `${findingName(f)} at ${f.selector}`).sort()).toEqual(["chat:complete at Answer complete", "chat:unexpected at #other"]);
  });
});
