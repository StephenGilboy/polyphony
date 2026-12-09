// ACC-0003 (acceptance 7): VoiceOver's poller counts failed reads, and a poll
// that mostly failed is an outside cause (reader:no-focus), not page findings.
import { describe, expect, it } from "vitest";
import { listenVoiceOver, pollerLost } from "../src/browser/vo-listen.ts";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("pollerLost", () => {
  it("given more than half the reads failed, then the poll is lost; given half or fewer, then it stands", () => {
    expect(pollerLost({ reads: 10, errors: 6 })).toBe(true);
    expect(pollerLost({ reads: 1, errors: 1 })).toBe(true);
    expect(pollerLost({ reads: 10, errors: 5 })).toBe(false);
    expect(pollerLost({ reads: 10, errors: 0 })).toBe(false);
  });
});

describe("listenVoiceOver with a stub read", () => {
  it("given a scripting that stops answering, then stop's counts say the poll is lost", async () => {
    let n = 0;
    const l = await listenVoiceOver({ now: () => 0, read: async () => (await delay(1), n++ < 2 ? "Heading level 1" : null) });
    await delay(40);
    const counts = await l.stop();
    expect(counts.errors).toBeGreaterThan(0);
    expect(pollerLost(counts)).toBe(true);
  });

  it("given a scripting that answers, then each change is heard once and the poll stands", async () => {
    const said = ["base", "base", "Answering", "Answering", "Answer complete"];
    let n = 0;
    const l = await listenVoiceOver({ now: () => 0, read: async () => (await delay(1), said[Math.min(n++, said.length - 1)] ?? null) });
    await delay(40);
    const counts = await l.stop();
    expect(l.heard.map((h) => h.text)).toEqual(["Answering", "Answer complete"]);
    expect(pollerLost(counts)).toBe(false);
  });
});
