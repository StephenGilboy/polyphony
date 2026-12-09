// TON-0003 acceptance: the publish command end to end against real local KV
// (through the fake KV API), with keys made at test time; TON-0002's
// ProfileStore then reads what was written, as Tonic would.
import { beforeEach, describe, expect, it } from "vitest";
import { pointerSigningInput, pointerText } from "../../src/domain/signed.ts";
import type { ProfileVersion } from "../../src/domain/profile.ts";
import {
  EXIT,
  KV,
  type World,
  currentPointer,
  document,
  docBytes,
  history,
  makeKey,
  keySet,
  makeWorld,
  publish,
  publishDoc,
  secondDocument,
  served,
  signWith,
  snapshot,
  versionKeys,
} from "./fixtures.ts";

let w: World;
beforeEach(async () => {
  w = await makeWorld();
});

const versionOf = (out: string): ProfileVersion => {
  const m = /(?:published|no change:) ([A-Za-z0-9_-]{43})/.exec(out);
  if (!m) throw new Error(`no version in: ${out}`);
  return m[1] as ProfileVersion;
};

describe("publish to staging", () => {
  it("given a valid Profile document, when it is published to staging, then its canonical bytes and signature are written under its version and then the current pointer moves to it", async () => {
    const r = await publishDoc(w, "staging", document());
    expect(r.code, r.text).toBe(EXIT.ok);
    const v = versionOf(r.out);
    const writes = w.api.writes().map((c) => `${c.method} ${c.key}`);
    expect(writes.indexOf(`PUT profile/version/${v}`)).toBeLessThan(writes.indexOf("PUT profile/current"));
    expect(await currentPointer("staging")).toEqual({ version: v, kid: "tonic-staging-1" });
    const s = await served("staging", w.keys.staging);
    expect(s.ok && s.version).toBe(v);
    expect(r.out).toMatch(/Tonic serves it within about a minute/);
  });

  it("given the document already current, when it is published again, then nothing is written and the command says no change", async () => {
    await publishDoc(w, "staging", document());
    const before = w.api.writes().length;
    const r = await publishDoc(w, "staging", document());
    expect(r.code, r.text).toBe(EXIT.ok);
    expect(r.out).toMatch(/^no change: [A-Za-z0-9_-]{43} is already current$/m);
    expect(w.api.writes().length).toBe(before);
  });

  it("given a new document, when it is published, then the command prints which sections and items were added, changed or removed, and which sources they cite, before writing", async () => {
    await publishDoc(w, "staging", document());
    const live: string[] = [];
    let diffBeforeFirstWrite = false;
    w.api.beforeWrite(() => true, async () => {
      diffBeforeFirstWrite = live.some((l) => l.startsWith("roles: changed: ")) && !live.some((l) => l.startsWith("published "));
    });
    const r = await publishDoc(w, "staging", secondDocument(), [], { sink: live });
    expect(r.code, r.text).toBe(EXIT.ok);
    expect(r.out).toMatch(/^roles: changed: .*Sample Widgets Co/m);
    expect(r.out).toMatch(/^projects: removed: /m);
    expect(r.out).toMatch(/cites: /);
    expect(diffBeforeFirstWrite).toBe(true);
  });

  it("given an invalid document, when it is published, then nothing is written and TON-0001's error is shown", async () => {
    const r = await publishDoc(w, "staging", document((d) => (d.as_of = "2026-02-30")));
    expect(r.code).toBe(EXIT.refused);
    expect(r.err).toMatch(/refused: the document is invalid at as_of: [a-z_]+/);
    expect(w.api.calls).toEqual([]);
  });
});

describe("rollback and withdraw", () => {
  it("given --rollback with a stored version that passes today's parser, when run, then only the current pointer moves", async () => {
    const v1 = versionOf((await publishDoc(w, "staging", document())).out);
    const v2 = versionOf((await publishDoc(w, "staging", secondDocument())).out);
    expect(v2).not.toBe(v1);
    const writesBefore = w.api.writes().length;
    const r = await publish(w, "staging", ["--rollback", v1]);
    expect(r.code, r.text).toBe(EXIT.ok);
    const writes = w.api.writes().slice(writesBefore).map((c) => c.key);
    expect(writes.filter((k) => k?.startsWith("profile/version/"))).toEqual([]);
    expect(writes).toContain("profile/current");
    expect(await currentPointer("staging")).toEqual({ version: v1, kid: "tonic-staging-1" });
    const s = await served("staging", w.keys.staging);
    expect(s.ok && s.version).toBe(v1);
  });

  it("given --rollback with a version that is not stored, when run, then nothing changes", async () => {
    await publishDoc(w, "staging", document());
    const before = await snapshot(KV.staging);
    const r = await publish(w, "staging", ["--rollback", `${"Q".repeat(42)}A`]);
    expect(r.code).toBe(EXIT.refused);
    expect(r.err).toMatch(/not stored/);
    expect(await snapshot(KV.staging)).toBe(before);
  });

  it("given --withdraw with a stored version that is not current, when run, then that version is deleted; given the current version, it is refused", async () => {
    const v1 = versionOf((await publishDoc(w, "staging", document())).out);
    const v2 = versionOf((await publishDoc(w, "staging", secondDocument())).out);
    const r = await publish(w, "staging", ["--withdraw", v1]);
    expect(r.code, r.text).toBe(EXIT.ok);
    expect(await versionKeys("staging")).toEqual([v2]);
    expect((await history("staging")).map((h) => h.version)).not.toContain(v1);
    const refused = await publish(w, "staging", ["--withdraw", v2]);
    expect(refused.code).toBe(EXIT.refused);
    expect(refused.err).toMatch(/is current/);
    expect(await versionKeys("staging")).toEqual([v2]);
  });
});

describe("rotate-key", () => {
  it("given --rotate-key, when run, then the current version and pointer are re-signed with a new key id, and once the old key id is dropped from Tonic's verifying keys no older version can be served again", async () => {
    const v1 = versionOf((await publishDoc(w, "staging", document())).out);
    const v2 = versionOf((await publishDoc(w, "staging", secondDocument())).out);
    const old = w.keys.staging;
    const fresh = await makeKey("tonic-staging-2");
    // The bootstrap's rotation: the content source trusts both while it re-signs; Tonic is redeployed with the new one only.
    const r = await publish(w, "staging", ["--rotate-key"], { key: fresh, verifying: keySet(fresh, old) });
    expect(r.code, r.text).toBe(EXIT.ok);
    expect(await currentPointer("staging")).toEqual({ version: v2, kid: "tonic-staging-2" });
    const now = await served("staging", fresh);
    expect(now.ok && now.version).toBe(v2);
    // Before the deploy, Tonic still trusts only the old key: Unavailable, not wrong.
    expect((await served("staging", old)).ok).toBe(false);
    // An attacker with the KV token repoints at the older version, still signed by the retired key: never served.
    const meta = (await KV.staging.getWithMetadata(`profile/version/${v1}`, "arrayBuffer")).metadata as { kid: string };
    expect(meta.kid).toBe("tonic-staging-1");
    const sig = await signWith(old, pointerSigningInput("staging", v1));
    await KV.staging.put("profile/current", pointerText({ environment: "staging", version: v1, kid: old.kid, signature: sig }));
    const after = await served("staging", fresh);
    expect(after.ok).toBe(false);
    // And a rollback to it is refused: it carries a retired key id.
    await KV.staging.put("profile/current", pointerText({ environment: "staging", version: v2, kid: fresh.kid, signature: await signWith(fresh, pointerSigningInput("staging", v2)) }));
    const rb = await publish(w, "staging", ["--rollback", v1], { key: fresh, verifying: keySet(fresh, old) });
    expect(rb.code).toBe(EXIT.refused);
    expect(rb.err).toMatch(/publish the document again/);
  });

  it("given the key already current, when --rotate-key runs again, then nothing is written", async () => {
    await publishDoc(w, "staging", document());
    const before = w.api.writes().length;
    const r = await publish(w, "staging", ["--rotate-key"]);
    expect(r.code, r.text).toBe(EXIT.ok);
    expect(r.out).toMatch(/no change/);
    expect(w.api.writes().length).toBe(before);
  });
});

describe("history and prune", () => {
  it("the pointer history records when each version stopped being current, so prune knows what is due", async () => {
    w.now = new Date("2026-01-01T00:00:00Z");
    const v1 = versionOf((await publishDoc(w, "staging", document())).out);
    w.now = new Date("2026-02-01T00:00:00Z");
    const v2 = versionOf((await publishDoc(w, "staging", secondDocument())).out);
    expect(await history("staging")).toEqual([
      { version: v1, from: "2026-01-01T00:00:00.000Z", until: "2026-02-01T00:00:00.000Z" },
      { version: v2, from: "2026-02-01T00:00:00.000Z", until: null },
    ]);
  });

  it("versions that are not current are deleted after the retention period by the same command's prune step, never the current one", async () => {
    w.now = new Date("2026-01-01T00:00:00Z");
    const v1 = versionOf((await publishDoc(w, "staging", document())).out);
    w.now = new Date("2026-02-01T00:00:00Z");
    const v2 = versionOf((await publishDoc(w, "staging", secondDocument())).out);
    w.now = new Date("2026-05-01T23:59:59Z");
    const early = await publish(w, "staging", ["--prune"]);
    expect(early.code, early.text).toBe(EXIT.ok);
    expect(await versionKeys("staging")).toEqual([v1, v2].sort());
    w.now = new Date("2026-05-02T00:00:00Z");
    const due = await publish(w, "staging", ["--prune"]);
    expect(due.code, due.text).toBe(EXIT.ok);
    expect(due.out).toMatch(new RegExp(`^pruned: ${v1}$`, "m"));
    expect(await versionKeys("staging")).toEqual([v2]);
    w.now = new Date("2027-12-01T00:00:00Z");
    await publish(w, "staging", ["--prune"]);
    expect(await versionKeys("staging")).toEqual([v2]);
  });

  it("given no change, then history repairs and prune deletions are reported separately, and --dry-run does neither", async () => {
    w.now = new Date("2026-01-01T00:00:00Z");
    const v1 = versionOf((await publishDoc(w, "staging", document())).out);
    w.now = new Date("2026-02-01T00:00:00Z");
    versionOf((await publishDoc(w, "staging", secondDocument())).out);
    await KV.staging.delete("profile/history");
    w.now = new Date("2026-12-01T00:00:00Z");
    const before = await snapshot(KV.staging);
    const dry = await publishDoc(w, "staging", secondDocument(), ["--dry-run"]);
    expect(dry.code, dry.text).toBe(EXIT.ok);
    expect(dry.out).toMatch(/^no change: /m);
    expect(dry.out).toMatch(/^would repair history: 2 rows$/m);
    expect(await snapshot(KV.staging)).toBe(before);
    const real = await publishDoc(w, "staging", secondDocument());
    expect(real.out).toMatch(/^no change: /m);
    expect(real.out).toMatch(/^history repaired: 2 rows$/m);
    // v1 was entered as not current from today, so it is not due yet.
    expect(real.out).not.toMatch(/^pruned:/m);
    expect(await versionKeys("staging")).toContain(v1);
    w.now = new Date("2027-03-02T00:00:00Z");
    const later = await publishDoc(w, "staging", secondDocument());
    expect(later.out).toMatch(/^no change: /m);
    expect(later.out).toMatch(new RegExp(`^pruned: ${v1}$`, "m"));
  });
});

describe("promotion to production", () => {
  it("given a version that is not current on staging, when it is published to production, then it is refused; the same version is accepted", async () => {
    await publishDoc(w, "staging", document());
    const refused = await publishDoc(w, "production", secondDocument());
    expect(refused.code).toBe(EXIT.refused);
    expect(refused.err).toMatch(/not staging's current version/);
    expect(await currentPointer("production")).toBeNull();
    const ok = await publishDoc(w, "production", document());
    expect(ok.code, ok.text).toBe(EXIT.ok);
    const s = await served("production", w.keys.production);
    expect(s.ok && s.version).toBe(versionOf(ok.out));
  });
});

describe("failures", () => {
  it("given a run interrupted after the version write, when it runs again, then it completes and writes nothing twice", async () => {
    w.api.beforeWrite((c) => c.key === "profile/current", async () => {
      throw new Error("the runner was stopped");
    });
    const first = await publishDoc(w, "staging", document());
    expect(first.code).not.toBe(EXIT.ok);
    expect(await currentPointer("staging")).toBeNull();
    const writesBefore = w.api.writes().length;
    const second = await publishDoc(w, "staging", document());
    expect(second.code, second.text).toBe(EXIT.ok);
    const keys = w.api.writes().slice(writesBefore).map((c) => c.key);
    expect(keys.filter((k) => k?.startsWith("profile/version/"))).toEqual([]);
    expect(keys.filter((k) => k === "profile/current")).toHaveLength(1);
    expect((await served("staging", w.keys.staging)).ok).toBe(true);
  });

  it("given two publishes racing, when both finish, then the current pointer names one complete signed version and the loser reports that current moved", async () => {
    let winner = "";
    w.api.beforeWrite((c) => c.key?.startsWith("profile/version/") === true, async () => {
      w.files.set("other.json", docBytes(secondDocument()));
      const r = await publish(w, "staging", ["other.json"]);
      winner = r.out;
    });
    const loser = await publishDoc(w, "staging", document());
    expect(loser.code).toBe(EXIT.refused);
    expect(loser.err).toMatch(/current moved/);
    const v = versionOf(winner);
    expect(await currentPointer("staging")).toEqual({ version: v, kid: "tonic-staging-1" });
    const s = await served("staging", w.keys.staging);
    expect(s.ok && s.version).toBe(v);
  });

  it("given an expired or revoked KV token, then the command stops before writing and says to run bootstrap --rotate polyphony-tonic-publish-<env>", async () => {
    w.api.revoked.add(w.tokens.staging);
    const r = await publishDoc(w, "staging", document());
    expect(r.code).toBe(EXIT.credential);
    expect(r.err).toMatch(/KV token expired or revoked: run `bootstrap --rotate polyphony-tonic-publish-staging`/);
    expect(w.api.writes()).toEqual([]);
    w.api.revoked.clear();
    await publishDoc(w, "staging", document());
    w.api.failNext((c) => c.key === "profile/current" && c.method === "PUT", 403);
    const mid = await publishDoc(w, "staging", secondDocument());
    expect(mid.code).toBe(EXIT.credential);
    expect(w.api.writes().filter((c) => c.key === "profile/history").length).toBe(1);
  });

  it("given the KV API rate-limits a write, then the command backs off and completes", async () => {
    w.api.failNext((c) => c.key === "profile/current" && c.method === "PUT", 429);
    const r = await publishDoc(w, "staging", document());
    expect(r.code, r.text).toBe(EXIT.ok);
    expect((await served("staging", w.keys.staging)).ok).toBe(true);
  });
});

