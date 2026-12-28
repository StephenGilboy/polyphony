// FER-0010 in the Workers runtime: the retention rules (D-39) reached from
// TypeScript, every decision made in WASM. Fermata reads rows and passes
// D1's Unix seconds; the cutoffs and the Subject verdict come back.
import { forgetAllowed, lapsedGrantCutoff, retentionCutoff, subjectCandidateCutoff, subjectForgettable, subjectLiveGrantCutoff, type GrantTimes } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { errorOf, value } from "./helpers";

const DAY = 24 * 60 * 60;
const NOW = 1_900_000_000;
// Synthetic SubjectIds, never anyone's.
const OWNER = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
const VISITOR = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

const judge = (createdAt: number, grants: readonly GrantTimes[]) => value(subjectForgettable(VISITOR, OWNER, createdAt, grants, NOW));

describe("Retention rules from TypeScript", () => {
  it("gives each record's cutoff, and none for what goes with its Subject", () => {
    expect(value(retentionCutoff("sign_in_link", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("grants_session", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("owner_session", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("owner_confirmation", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("owner_held_request", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("pending_owner_grant", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("retired_refresh_token", NOW))).toBe(NOW - DAY);
    expect(value(retentionCutoff("audit_log", NOW))).toBe(NOW - 366 * DAY);
    for (const r of ["email", "subject_id", "last_used"] as const) expect(value(retentionCutoff(r, NOW))).toBeNull();
    expect(value(subjectCandidateCutoff(NOW))).toBe(NOW - 90 * DAY);
    expect(value(subjectLiveGrantCutoff(NOW))).toBe(NOW - 180 * DAY);
    expect(value(lapsedGrantCutoff("retired_refresh_token", NOW))).toBe(NOW - DAY - 90 * DAY);
    expect(value(lapsedGrantCutoff("sign_in_link", NOW))).toBeNull();
  });

  it("forgets a Visitor whose last Grant ended more than 90 days ago, and keeps one whose Grant ended since", () => {
    expect(judge(NOW - 121 * DAY, [{ grantedAt: NOW - 120 * DAY, endedAt: NOW - 119 * DAY }])).toBe("Forget");
    expect(judge(NOW - 121 * DAY, [{ grantedAt: NOW - 100 * DAY, endedAt: NOW - 89 * DAY }])).toBe("Keep");
    expect(judge(NOW - 90 * DAY, [])).toBe("Forget");
  });

  it("security: a Grant with no end entry counts as live until the longest Grant lifetime has passed", () => {
    expect(judge(NOW - 200 * DAY, [{ grantedAt: NOW - 89 * DAY, endedAt: null }])).toBe("Keep");
  });

  it("security: the Owner is never forgotten by the run, and Forget me refuses them", () => {
    expect(value(subjectForgettable(OWNER, OWNER, 1, [{ grantedAt: 1, endedAt: 2 }], NOW))).toBe("Keep");
    expect(value(forgetAllowed(OWNER, OWNER))).toBe("OwnerRefused");
    expect(value(forgetAllowed(VISITOR, OWNER))).toBe("Allowed");
    expect(value(forgetAllowed(VISITOR, undefined))).toBe("Allowed");
  });

  it("security: a time WASM can't read keeps the Subject, and a shape TypeScript can't read is refused", () => {
    expect(judge(0.5, [])).toBe("Keep");
    expect(judge(NOW - 300 * DAY, [{ grantedAt: Number.NaN, endedAt: null }])).toBe("Keep");
    expect(errorOf(subjectForgettable(VISITOR, OWNER, 1, [{ grantedAt: 1, endedAt: -1 }], NOW)).type).toBe("MalformedInput");
    expect(errorOf(subjectForgettable(VISITOR, OWNER, 1, [null as unknown as GrantTimes], NOW)).type).toBe("MalformedInput");
    expect(errorOf(retentionCutoff("SignInLink" as never, NOW)).type).toBe("InvalidName");
    expect(forgetAllowed("chat", undefined).ok).toBe(false);
  });
});
