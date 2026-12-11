// FER-0001 in the Workers runtime: Counterpoint's lifetime rules (D-240)
// and the Subject kind reached from TypeScript, every decision made in WASM.
// Lifetimes here are made up for the tests (D-06).
import {
  type Lifetimes,
  accessTokenLifetime,
  grantExpiresAt,
  grantLifetime,
  mayRefresh,
  parseLifetimes,
  parseOwnerSubject,
  signInLinkState,
  subjectKind,
} from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { errorOf, value } from "./helpers";

const NOW = 1_765_000_000;
const TEXT = JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864_000, grant_owner: 432_000 });
// Synthetic SubjectIds, never anyone's.
const OWNER = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
const VISITOR = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

function lifetimes(): Lifetimes {
  return value(parseLifetimes(TEXT));
}

describe("lifetimes from config", () => {
  it("accepts lifetimes in bounds and answers them", () => {
    expect(lifetimes()).toEqual({ sign_in_link: 420, access_token: 1800, grant_visitor: 864_000, grant_owner: 432_000 });
  });

  it("refuses a lifetime out of bounds naming the setting and reason, never the value", () => {
    const e = errorOf(parseLifetimes(TEXT.replace("1800", "987654")));
    expect(e).toEqual({ type: "InvalidLifetime", detail: { setting: "access_token", reason: "AboveCeiling" } });
    expect(JSON.stringify(e)).not.toContain("987654");
  });

  it("refuses text that is not a string, or holds a lone surrogate, as MalformedInput", () => {
    expect(errorOf(parseLifetimes(42 as unknown as string))).toEqual({ type: "MalformedInput" });
    expect(errorOf(parseLifetimes("\ud800"))).toEqual({ type: "MalformedInput" });
  });
});

describe("Sign-in link, Grant and Access token rules", () => {
  it("a Sign-in link is usable until its lifetime ends, then expired; once used, used", () => {
    const l = lifetimes();
    expect(value(signInLinkState(NOW, false, NOW + 419, l))).toBe("Usable");
    expect(value(signInLinkState(NOW, false, NOW + 420, l))).toBe("Expired");
    expect(value(signInLinkState(NOW, true, NOW, l))).toBe("Used");
    expect(value(signInLinkState(NOW + 1, false, NOW, l))).toBe("Expired");
  });

  it("a Grant lives its Subject kind's lifetime", () => {
    const l = lifetimes();
    expect(value(grantLifetime("Visitor", l))).toBe(864_000);
    expect(value(grantLifetime("Owner", l))).toBe(432_000);
    expect(value(grantExpiresAt(NOW, "Visitor", l))).toBe(NOW + 864_000);
  });

  it("an Access token is cut to its Grant, none under the floor, and mayRefresh is the same rule", () => {
    const l = lifetimes();
    expect(value(accessTokenLifetime(NOW + 864_000, NOW, l))).toBe(1800);
    expect(value(accessTokenLifetime(NOW + 100, NOW, l))).toBe(100);
    expect(value(accessTokenLifetime(NOW + 59, NOW, l))).toBeNull();
    expect(value(mayRefresh(NOW + 59, NOW))).toBe(false);
    expect(value(mayRefresh(NOW + 60, NOW))).toBe(true);
    expect(value(mayRefresh(NOW, NOW + 1))).toBe(false);
  });

  it("refuses times that are not whole Unix seconds", () => {
    const l = lifetimes();
    expect(errorOf(signInLinkState(NOW + 0.5, false, NOW, l)).type).toBe("TimeOutOfRange");
    expect(errorOf(mayRefresh("1" as unknown as number, NOW))).toEqual({ type: "MalformedInput" });
  });

  it("subjectKind says Owner only for the configured Owner", () => {
    expect(value(subjectKind(OWNER, OWNER))).toBe("Owner");
    expect(value(subjectKind(VISITOR, OWNER))).toBe("Visitor");
    expect(value(subjectKind(OWNER, undefined))).toBe("Visitor");
    expect(errorOf(subjectKind("chat", OWNER)).type).toBe("InvalidOpaqueId");
  });

  it("parseOwnerSubject accepts a SubjectId and refuses chat, empty or malformed", () => {
    expect(value(parseOwnerSubject(OWNER))).toBe(OWNER);
    for (const bad of ["chat", "", "not a subject id"]) expect(errorOf(parseOwnerSubject(bad)).type).toBe("InvalidOpaqueId");
  });
});
