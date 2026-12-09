// ACC-0003 (acceptance 7): a reader that fails for a reason outside our
// pages is retried once, then reported as an outside cause, never as a page
// finding.
import { describe, expect, it } from "vitest";
import { ReaderOutside, withOneRetry } from "../src/browser/retry.ts";

describe("withOneRetry", () => {
  it("given a start that fails once, then the second try is used and the first failure is noted", async () => {
    let n = 0;
    const notes: string[] = [];
    const out = await withOneRetry("reader:not-started", async () => {
      n++;
      if (n === 1) throw new Error("VoiceOver did not start");
      return "started";
    }, { waitMs: 0, note: (m) => notes.push(m), recover: async () => undefined });
    expect(out).toBe("started");
    expect(n).toBe(2);
    expect(notes.join("\n")).toMatch(/VoiceOver did not start/);
  });

  it("given a start that fails twice, then ReaderOutside with the named cause, after exactly two tries and one recovery", async () => {
    let n = 0;
    let recovered = 0;
    const err = await withOneRetry("reader:no-focus", async () => {
      n++;
      throw new Error("no web content");
    }, { waitMs: 0, note: () => undefined, recover: async () => void recovered++ }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReaderOutside);
    expect((err as ReaderOutside).cause).toBe("reader:no-focus");
    expect(n).toBe(2);
    expect(recovered).toBe(1);
  });
});
