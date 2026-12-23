// What counts as a jump in Sign-in mail, and the alert's words (threat
// model B18). Pure.
import { describe, expect, it } from "vitest";
import type { SignInLimits } from "../../src/domain/sign_in/limits.ts";
import { JUMP_FLOOR, JUMP_TIMES, isJump, volumeAlertMail, volumeSince } from "../../src/domain/sign_in/volume.ts";

const limits = (count: number): SignInLimits => ({ perEmail: { count, windowSeconds: 600 } });
const T = Date.UTC(2026, 11, 23, 21, 17) / 1000;
const mail = (over: Partial<Parameters<typeof volumeAlertMail>[0]> = {}) =>
  volumeAlertMail({ to: "owner@example.test", from: "sign-in@example.test", siteName: "Example Site", environment: "production", volume: { links: 64, addresses: 58 }, countedAt: T, now: T, ...over });

describe("a jump in Sign-in mail", () => {
  it("is five times the per-email limit's count of links in the hour, and not one fewer", () => {
    for (const count of [10, 37, 100]) {
      expect(isJump(JUMP_TIMES * count - 1, limits(count))).toBe(false);
      expect(isJump(JUMP_TIMES * count, limits(count))).toBe(true);
    }
  });

  it("is never fewer links than the floor, however low the per-email limit is", () => {
    for (const count of [1, 2, 3]) {
      expect(isJump(JUMP_FLOOR - 1, limits(count))).toBe(false);
      expect(isJump(JUMP_FLOOR, limits(count))).toBe(true);
    }
  });

  it("is the same whatever window the per-email limit has", () => {
    for (const windowSeconds of [60, 3600, 86_400]) {
      expect(isJump(49, { perEmail: { count: 10, windowSeconds } })).toBe(false);
      expect(isJump(50, { perEmail: { count: 10, windowSeconds } })).toBe(true);
    }
  });

  it("is counted over the hour before now", () => {
    expect(volumeSince(T)).toBe(T - 3600);
    expect(volumeSince(10)).toBe(0);
  });
});

describe("the alert about a jump", () => {
  it("says what was counted, what it may be and what to do, word for word", () => {
    expect(mail()).toEqual({
      to: "owner@example.test",
      from: "sign-in@example.test",
      subject: "Unusual number of sign-in emails from Example Site (production)",
      text: `Production tried to send an unusual number of sign-in emails in the last hour. Some may not have been delivered.

  Emails: 64, for 58 different addresses
  Counted: 23 December 2026 at 21:17 UTC

If you just shared the site with a lot of people, this may be them. There is nothing to do.

If not, someone may be typing in other people's addresses to fill their inboxes. These emails alone give nobody access. The limits for each address and each network are still on, but a flood from many networks can get past them.

To look into it, ask Claude to follow "Sign-in emails" in development/runbooks/alerts.md.

You will get at most one of these emails a day from production, even if it keeps going.
`,
    });
  });

  it("names the environment it came from", () => {
    const m = mail({ environment: "staging" });
    expect(m?.subject).toContain("(staging)");
    expect(m?.text).toMatch(/^Staging tried to send .* a day from staging,/s);
    expect(JSON.stringify(m)).not.toMatch(/production/i);
  });

  it("says one address when it was one", () => {
    expect(mail({ volume: { links: 64, addresses: 1 } })?.text).toContain("Emails: 64, for one address\n");
  });

  it("sent late, doesn't call the hour it counted the last one", () => {
    const text = mail({ now: T + 3600 })?.text;
    expect(text).toContain("Production tried to send an unusual number of sign-in emails in one hour.");
    expect(text).toContain("Counted: 23 December 2026 at 21:17 UTC");
    expect(text).not.toContain("last hour");
  });

  it("security: is not built when a part could inject a header or an address isn't one", () => {
    expect(mail({ siteName: "Example\r\nBcc: x@example.test" })).toBeNull();
    expect(mail({ to: "owner@example.test\r\nBcc: x@example.test" })).toBeNull();
    expect(mail({ from: "nobody" })).toBeNull();
  });
});
