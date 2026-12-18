// OVT-0003 PR 1 (FU-728, D-360): Lockdown's state for Cadence's PublicChat,
// which holds no token. Fermata's TokenAuthority answers lockdownState() as
// on, off or unknown. Counterpoint decides from the Lockdown read (storage
// never decides), so rows that disagree are never off, and a store that
// can't answer is unknown, which the chat counts as on.
import { describe, expect, it } from "vitest";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor } from "./harness.ts";

freshStorePerTest();

const row = (state: string) => db.prepare("INSERT INTO lockdown_events (state, via) VALUES (?1, 'web')").bind(state).run();

describe("Fermata answers Lockdown's state with no token (OVT-0003)", () => {
  it("given Lockdown was never pressed, then lockdownState() answers off", async () => {
    expect(await fermataFor().authority().lockdownState()).toBe("off");
  });

  it("given Lockdown is pressed, then lockdownState() answers on", async () => {
    await row("on");
    expect(await fermataFor().authority().lockdownState()).toBe("on");
  });

  it("given Lockdown was pressed and cleared, then lockdownState() answers off", async () => {
    await row("on");
    await row("off");
    expect(await fermataFor().authority().lockdownState()).toBe("off");
  });
});

describe("security: lockdownState() fails closed (OVT-0003)", () => {
  it("given Lockdown rows that disagree (a newest row that is neither on nor off), then lockdownState() is not off", async () => {
    await row("on");
    await row("sideways");
    expect(await fermataFor().authority().lockdownState()).not.toBe("off");
  });

  it("given an off row with no Lockdown ever started, then lockdownState() is not off", async () => {
    await row("off");
    expect(await fermataFor().authority().lockdownState()).not.toBe("off");
  });

  it("given D1 can't answer, then lockdownState() answers unknown", async () => {
    const f = fermataFor({ over: { DB: { prepare: () => { throw new Error("d1 down"); }, batch: () => Promise.reject(new Error("d1 down")) } } });
    expect(await f.authority().lockdownState()).toBe("unknown");
  });

  it("given Fermata's config can't start, then lockdownState() answers unknown", async () => {
    const f = fermataFor({ over: { SUBJECT_PEPPER: undefined } });
    expect(await f.authority().lockdownState()).toBe("unknown");
  });
});

describe("the chat's Lockdown answer is Counterpoint's (OVT-0003)", () => {
  it("given each Lockdown read, then lockdownStateAnswer maps Allow to off, Locked to on and anything unreadable to unknown", async () => {
    const { lockdownStateAnswer } = await import("../../src/domain/oauth/standing.ts");
    expect(lockdownStateAnswer({ newest: null, since: null, mark: null })).toBe("off");
    expect(lockdownStateAnswer({ newest: "on", since: 1_700_000_000, mark: 1 })).toBe("on");
    expect(lockdownStateAnswer({ newest: "off", since: 1_700_000_000, mark: 1 })).toBe("off");
    expect(lockdownStateAnswer({ newest: "on", since: null, mark: null })).not.toBe("off");
    expect(lockdownStateAnswer({ newest: "bogus" as never, since: 1, mark: 1 })).not.toBe("off");
  });
});
