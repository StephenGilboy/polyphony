// OVT-0005 PR 3: the turn's Server-Sent Events (acceptance 4; security 8):
// one line of JSON per event, nothing that can break a line or an event,
// no HTML, and the generic error saying nothing internal.
import { describe, expect, it } from "vitest";
import { refusal } from "../../src/domain/chat/answers.ts";
import { CHUNK, encodeEvent, textEvents } from "../../src/domain/chat/sse.ts";
import { hostileStrings } from "./generate.ts";

describe("given the turn's events (acceptance 4)", () => {
  it("then each kind is encoded as an event line, one data line of JSON and a blank line", () => {
    expect(encodeEvent({ kind: "tool", tool: "tonic_profile" })).toBe('event: tool\ndata: {"tool":"tonic_profile"}\n\n');
    expect(encodeEvent({ kind: "text", text: "Hi." })).toBe('event: text\ndata: {"text":"Hi."}\n\n');
    expect(encodeEvent({ kind: "done" })).toBe("event: done\ndata: {}\n\n");
  });

  it("security: then the error event is the generic refusal and nothing internal (security 8)", () => {
    expect(encodeEvent({ kind: "error", code: "failed" })).toBe(`event: error\ndata: ${JSON.stringify(refusal("failed").body)}\n\n`);
  });

  it("security: property: no text, however hostile, adds a line, an event or a field", () => {
    for (const s of [...hostileStrings(500), "a\r\nevent: done\n\ndata: x", "\u2028\u2029", "\r", "\n\n"]) {
      const e = encodeEvent({ kind: "text", text: s });
      expect(e.split(/\r\n|\r|\n|\u2028|\u2029/)).toHaveLength(4);
      expect(JSON.parse(e.split("\n")[1]?.slice(6) ?? "")).toEqual({ text: s });
    }
  });

  it("then an answer is chunked by code points, keeping emoji whole, and joins back to itself", () => {
    const text = "😀".repeat(CHUNK) + "end";
    const events = textEvents(text);
    expect(events).toHaveLength(2);
    expect(events.map((e) => (e.kind === "text" ? e.text : "")).join("")).toBe(text);
    expect(textEvents("")).toEqual([]);
  });
});
