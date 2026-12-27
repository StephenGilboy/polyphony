import { describe, expect, it } from "vitest";
import {
  type Candidate, type CopyIndex, type Declaration, KEEP_SECONDS, acceptsSet, chooseCopy, judgeStore, judgingCopy, missingPart, partPath, setIdAt, setTime, setsToPrune, shrunkStores,
} from "../src/index.ts";
import { NOW, SET } from "./fixtures/world.ts";

const DAY = 86_400;
const night = (n: number) => setIdAt(NOW + n * DAY);
const DECLARATION: Declaration = {
  component: "c",
  stores: [
    { store: "db", kind: "d1", binding: "DB", tables: [], leftOut: {} },
    { store: "files", kind: "r2", binding: "R2", prefixes: [], leftOut: {} },
    { store: "log", kind: "r2", binding: "LOG", prefixes: [], leftOut: {}, mayBeEmpty: true },
  ],
  secrets: ["KEY"],
  secretsLeftOut: {},
};
type Counts = { db?: number; files?: number; log?: number };
function index(n: number, counts: Counts = {}, over: Partial<CopyIndex> = {}): CopyIndex {
  const part = (store: string, kind: "d1" | "r2" | "secrets", resource: string, count: number) => ({ store, kind, resource, count, bytes: 1, sha256: "0".repeat(64) });
  return {
    v: 1, environment: "production", component: "c", set: night(n), madeAt: NOW + n * DAY, commit: "abc", sealedTo: ["owner-1"], startedEmpty: [], tooLarge: [],
    parts: [part("db", "d1", "db-1", counts.db ?? 5), part("files", "r2", "files", counts.files ?? 5), part("log", "r2", "log", counts.log ?? 5), part("secrets", "secrets", "", 1)],
    ...over,
  };
}
const good = (n: number, counts?: Counts, over?: Partial<CopyIndex>): Candidate => ({ set: night(n), index: index(n, counts, over) });
const failed = (n: number): Candidate => ({ set: night(n), refused: "no index" });
const choose = (...c: Candidate[]) => {
  const { chosen, passedOver } = chooseCopy(DECLARATION, c);
  return { chosen: chosen?.set ?? null, passedOver: passedOver.map((p) => p.set) };
};

describe("Which copy says whether a store was lost", () => {
  const judging = (...c: Candidate[]) => judgingCopy(DECLARATION, c)?.set ?? null;
  const lacksPart = (n: number, counts?: Counts): Candidate => ({ set: night(n), index: index(n, counts), refused: "db is missing" });

  it("Given the newest copy lacks a part, then it still says so, though an older one is restored", () => {
    expect(judging(good(1), lacksPart(2))).toBe(night(2));
    expect(choose(good(1), lacksPart(2)).chosen).toBe(night(1));
  });
  it("Given a copy whose index didn't verify, then it says nothing", () => {
    expect(judging(good(1), failed(2))).toBe(night(1));
    expect(judging(failed(2))).toBeNull();
  });
  it("Given copies of a new, empty store after a loss, then the copy from before says so", () => {
    expect(judging(good(1), good(2, { db: 0 }), lacksPart(3, { db: 0 }))).toBe(night(1));
  });
});

describe("Which copy is restored", () => {
  it("Given several good copies, then the newest is chosen, whatever order they come in", () => {
    expect(choose(good(1), good(3), good(2))).toEqual({ chosen: night(3), passedOver: [] });
  });
  it("Given a lost store, two failed nights and then two copies of the new, empty store, then the last copy from before the loss is chosen", () => {
    expect(choose(good(1), good(2), failed(3), failed(4), good(5, { db: 0 }), good(6, { db: 0 }))).toEqual({ chosen: night(2), passedOver: [night(6), night(5), night(4), night(3)] });
  });
  it("Given a copy is passed over, then the reason names the store and the copy that had data", () => {
    const { passedOver } = chooseCopy(DECLARATION, [good(1), good(2, { files: 0 }), failed(3)]);
    expect(passedOver).toEqual([{ set: night(3), reason: "no index" }, { set: night(2), reason: `files is empty, but had data in ${night(1)}` }]);
  });
  it("Given a store that may be empty has emptied, then the newest copy is still chosen", () => {
    expect(choose(good(1), good(2, { log: 0 })).chosen).toBe(night(2));
  });
  it("Given a store that never had data, then its emptiness says nothing", () => {
    expect(choose(good(1, { files: 0 }), good(2, { files: 0 })).chosen).toBe(night(2));
  });
  it("Given a sharp shrink, then the copy is still used", () => {
    expect(choose(good(1, { db: 5000 }), good(2, { db: 1 })).chosen).toBe(night(2));
  });
  it("Given the Owner started a store empty, then no older copy is used, even when nothing newer is usable", () => {
    const chose = good(3, { db: 0 }, { startedEmpty: ["db"] });
    expect(choose(good(1), good(2), chose, failed(4)).chosen).toBe(night(3));
    expect(choose(good(2), chose, good(4, { db: 0 })).chosen).toBe(night(4));
    expect(choose(good(2), good(3, { db: 0, files: 0 }, { startedEmpty: ["db"] })).chosen).toBeNull();
  });
  it("Given the copy that recorded a start empty has since lost a part, then the choice still stands", () => {
    const broken: Candidate = { set: night(2), refused: "files is missing", index: index(2, { db: 0 }, { startedEmpty: ["db"] }) };
    expect(choose(good(1), broken, good(3, { db: 0 })).chosen).toBe(night(3));
    expect(choose(good(1), broken).chosen).toBeNull();
  });
  it("Given data after a start empty, then a later loss is still seen", () => {
    expect(choose(good(1), good(2, { db: 0 }, { startedEmpty: ["db"] }), good(3, { db: 2 }), good(4, { db: 0 })).chosen).toBe(night(3));
  });
  it("Given no copy verifies, then none is chosen", () => {
    expect(choose(failed(1), failed(2)).chosen).toBeNull();
    expect(choose()).toEqual({ chosen: null, passedOver: [] });
  });
});

describe("Whether a copy is complete", () => {
  const i = index(0);
  const all = new Map(i.parts.map((p, order) => [partPath(i.set, "c", order, p.store), { bytes: p.bytes, sha256: p.sha256 }]));
  it("Given every part in its place, then it is", () => expect(missingPart(i, all)).toBeNull());
  it("Given a part taken out, altered or of another length, then it isn't, and the store is named", () => {
    const path = partPath(i.set, "c", 1, "files");
    expect(missingPart(i, new Map([...all].filter(([p]) => p !== path)))).toBe("files is missing");
    expect(missingPart(i, new Map([...all, [path, { bytes: 1, sha256: "1".repeat(64) }]]))).toBe("files was altered");
    expect(missingPart(i, new Map([...all, [path, { bytes: 2, sha256: "0".repeat(64) }]]))).toBe("files was altered");
  });
});

describe("Whether a store was lost", () => {
  const chosen = index(0);
  it("Given anything in the store, then it is never lost, even when it is another store", () => {
    expect(judgeStore({ empty: false, resource: "db-2" }, chosen, "db")).toBe("has-data");
  });
  it("Given an empty store with another identity, then it was lost", () => {
    expect(judgeStore({ empty: true, resource: "db-2" }, chosen, "db")).toBe("lost");
  });
  it("Given an empty store the copy names, then it was emptied and is left alone", () => {
    expect(judgeStore({ empty: true, resource: "db-1" }, chosen, "db")).toBe("emptied");
  });
  it("Given an empty bucket, then only one made after the copy is a lost one", () => {
    expect(judgeStore({ empty: true, resource: "files", createdAt: NOW + 1 }, chosen, "files")).toBe("lost");
    expect(judgeStore({ empty: true, resource: "files", createdAt: NOW - 1 }, chosen, "files")).toBe("emptied");
    expect(judgeStore({ empty: true, resource: "files", createdAt: NOW }, chosen, "files")).toBe("emptied");
    expect(() => judgeStore({ empty: true, resource: "files" }, chosen, "files")).toThrow(/not known/);
  });
  it("Given no copy, or none of this store, then the answer says so", () => {
    expect(judgeStore({ empty: true, resource: "db-2" }, null, "db")).toBe("no-copy");
    expect(judgeStore({ empty: true, resource: "x" }, chosen, "new")).toBe("no-copy");
  });
});

describe("Which sets are deleted", () => {
  const now = NOW + 40 * DAY;
  const kept = (n: number, components: Record<string, boolean> = { a: true, b: true }) => ({ set: night(n), components });
  it("Given a copy is 30 days old and each of its components has a newer usable one, then it goes", () => {
    expect(setsToPrune([kept(0), kept(10), kept(11), kept(39)], now)).toEqual([night(0), night(10)]);
    expect(setTime(night(10))).toBe(now - KEEP_SECONDS);
  });
  it("Given one component's copies have failed since, then the sets that hold its last good copy stay", () => {
    expect(setsToPrune([kept(0), kept(1), kept(39, { a: true })], now)).toEqual([night(0)]);
    expect(setsToPrune([kept(0), kept(39, { a: true, b: false })], now)).toEqual([]);
  });
  it("Given only old sets, then the newest stays", () => {
    expect(setsToPrune([kept(0), kept(1)], now)).toEqual([night(0)]);
  });
  it("Given something that is no set, then it is neither deleted nor counted as newer", () => {
    expect(setsToPrune([kept(0), { set: "zzz", components: { a: true, b: true } }], now)).toEqual([]);
  });
});

describe("What a set may be called", () => {
  it("Given a set dated next year, or more than ten minutes away either side, then a Worker refuses it", () => {
    expect(acceptsSet(SET, NOW)).toBe(true);
    expect(acceptsSet(SET, NOW + 600)).toBe(true);
    for (const at of [NOW + 601, NOW - 601, NOW - 365 * DAY]) expect(acceptsSet(SET, at)).toBe(false);
  });
  it("Given anything that isn't a real time, then it is no set", () => {
    for (const id of ["", "20261332T000000Z", "20270230T000000Z", "../../x", `${SET}/`, SET.toLowerCase()]) expect(setTime(id)).toBeNull();
  });
  it("Given a malformed store or component, then it gets no path", () => {
    for (const bad of ["", "../x", "A", "a/b"]) {
      expect(() => partPath(SET, bad, 0, "db")).toThrow();
      expect(() => partPath(SET, "c", 0, bad)).toThrow();
    }
  });
});

describe("Given tonight's copy beside the last good one", () => {
  const shrunk = (before: Counts, after: Counts) => shrunkStores(DECLARATION, index(1, before), index(2, after));
  it("when a store lost more than half of what it had, then it is named", () => {
    expect(shrunk({ db: 10, files: 100 }, { db: 4, files: 49 })).toEqual(["db", "files"]);
    expect(shrunk({ db: 10, files: 100 }, { db: 0, files: 50 })).toEqual(["db"]);
  });
  it("when it held only a few rows, kept half or grew, or may be empty, then it isn't", () => {
    expect(shrunk({ db: 9, files: 10, log: 500 }, { db: 0, files: 5, log: 0 })).toEqual([]);
    expect(shrunk({ db: 10 }, { db: 1000 })).toEqual([]);
  });
});
