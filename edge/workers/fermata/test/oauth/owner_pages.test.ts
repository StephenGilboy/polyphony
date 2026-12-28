// FER-0013 PR 4 (D-426): OwnerPages, what Cadence will ask for the Owner's
// own pages: who a browser's Owner session stands for, to open a
// Confirmation, and to use a confirmed one. On real local D1, with the
// confirming done over HTTP as a browser does it. Every no is the same.
import { createExecutionContext } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { grantableScopes } from "@polyphony/counterpoint";
import { describe, expect, it, vi } from "vitest";
import { OWNER_COOKIE } from "../../src/domain/grants_view/owner_session.ts";
import { OwnerPages } from "../../src/index.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest, subjectId } from "../storage/fixtures.ts";
import { db, holdClockPerTest, rows } from "./harness.ts";
import { type F, H, OWNER, clear, codeFor, events, fermata, grantsSession, now, ownerSession, post, press, random, sent, step, without } from "./owner_harness.ts";

freshStorePerTest();
holdClockPerTest();

const KIND = "lessons_review";
const DIGEST = "ab".repeat(32);
const COUNTS = { publish: 7, for_everyone: 6, turn_down: 2 };
const NO = { ok: false };

const ownerPages = (f: F) => new OwnerPages(createExecutionContext(), f.env);
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
const confirm = (f: F, cookie: string, reference: string, code: string) => post(f, "/oauth/confirm", cookie, { c: reference, code });
const scopesOf = (a: unknown) => String((a as { scopes?: string }).scopes).split(" ");

async function open(f: F, cookie: string): Promise<string> {
  const a = await ownerPages(f).openConfirmation(cookie, KIND, DIGEST, COUNTS);
  if (!a.ok) throw new Error("not opened");
  return a.reference;
}

/** A signed-in Owner with one confirmed Confirmation. */
async function confirmed(over: Record<string, unknown> = {}) {
  const f = fermata(over);
  const { cookie, id, hash } = await ownerSession(f);
  const reference = await open(f, cookie);
  expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(303);
  return { f, cookie, id, hash, reference };
}

/** The three calls, each as it would work for this cookie and reference. */
const allThree = (f: F, cookie: unknown, reference: unknown) => {
  const p = ownerPages(f);
  return Promise.all([p.session(cookie), p.openConfirmation(cookie, KIND, DIGEST, COUNTS), p.useConfirmation(cookie, KIND, reference)]);
};

describe("given a live Owner session, when Cadence asks who it stands for", () => {
  it("then Fermata answers the Owner's SubjectId, the live Motifs' Scopes and when the session ends, 12 hours after it began at the latest", async () => {
    const f = fermata();
    const signedIn = sent(await step(f, (await grantsSession(f)).cookie, await codeFor()));
    const cookie = signedIn.split("; ").find((c) => c.startsWith(`${OWNER_COOKIE}=`)) ?? "";
    const a = await ownerPages(f).session(cookie);
    expect(a).toEqual({ ok: true, subjectId: OWNER, scopes: expect.any(String), endsAt: now() + 12 * H });
    expect(scopesOf(a)).toEqual(expect.arrayContaining(["cadence:read", "echo:read"]));
    const older = await ownerSession(f, { begun: 1800 });
    expect(await ownerPages(f).session(older.cookie)).toMatchObject({ ok: true, endsAt: now() + 12 * H - 1800 });
  });

  it("security: then its Scopes are the Owner's in the live Motifs alone, and none of Reach Page is among them", async () => {
    const all = grantableScopes(OWNER, OWNER);
    if (!all.ok) throw new Error("no Scopes");
    const f = fermata({ LIVE_COMPONENTS: JSON.stringify(["cadence", "fermata", "motif-fugue"]) });
    const { cookie } = await ownerSession(f);
    const scopes = scopesOf(await ownerPages(f).session(cookie));
    expect(scopes).toEqual(all.value.filter((s) => s.startsWith("fugue:") || s.startsWith("cadence:")));
    expect(scopes).toContain("fugue:write");
    expect(scopes).not.toContain("fugue:preview");
  });

  it("then each call is a use of the session, and none moves its final end", async () => {
    const f = fermata();
    const seen = async () => (await rows("owner_sessions"))[0]?.["last_seen"];
    const { cookie } = await ownerSession(f, { begun: 1000, seen: 900 });
    const endsAt = now() - 1000 + 12 * H;
    for (const call of [() => ownerPages(f).session(cookie), () => ownerPages(f).openConfirmation(cookie, KIND, DIGEST, COUNTS), () => ownerPages(f).useConfirmation(cookie, KIND, random())]) {
      later(61);
      await call();
      expect(await seen()).toBe(now());
    }
    expect(await ownerPages(f).session(cookie)).toMatchObject({ endsAt });
  });
});

describe("given a live Owner session, when Cadence opens a Confirmation", () => {
  it("then a right code confirms it over HTTP, and Fermata answers its kind and digest exactly once", async () => {
    const { f, cookie, reference } = await confirmed();
    expect(await ownerPages(f).useConfirmation(cookie, KIND, reference)).toEqual({ ok: true, kind: KIND, digest: DIGEST });
    expect(await ownerPages(f).useConfirmation(cookie, KIND, reference)).toEqual(NO);
  });

  it("then the reference is new each time, 32 random bytes, and the row holds neither it nor the session's id", async () => {
    const f = fermata();
    const { cookie, id } = await ownerSession(f);
    const [a, b] = [await open(f, cookie), await open(f, cookie)];
    expect(a).not.toBe(b);
    for (const r of [a, b]) expect(r).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = await rows("owner_confirmations");
    expect(stored).toMatchObject([{ kind: KIND, digest: DIGEST, counts: JSON.stringify(COUNTS), confirmed_at: null }]);
    for (const secret of [a, b, id]) expect(JSON.stringify(stored)).not.toContain(secret);
  });

  it("security: then it can't be used before a code confirmed it, and a try uses nothing up", async () => {
    const f = fermata();
    const { cookie } = await ownerSession(f);
    const reference = await open(f, cookie);
    expect(await ownerPages(f).useConfirmation(cookie, KIND, reference)).toEqual(NO);
    expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(303);
    expect(await ownerPages(f).useConfirmation(cookie, KIND, reference)).toMatchObject({ ok: true });
  });

  it("security: when it is used as another kind or by another session, then it is refused and can still be used as its own", async () => {
    const { f, cookie, reference } = await confirmed();
    const other = await ownerSession(f);
    expect(await ownerPages(f).useConfirmation(cookie, "motif_approval", reference)).toEqual(NO);
    expect(await ownerPages(f).useConfirmation(other.cookie, KIND, reference)).toEqual(NO);
    expect(await ownerPages(f).useConfirmation(cookie, KIND, reference)).toMatchObject({ ok: true });
  });

  it("security: when what it is opened with isn't one of Counterpoint's kinds, a digest and that kind's counts, then nothing is stored", async () => {
    const f = fermata();
    const { cookie } = await ownerSession(f);
    const p = ownerPages(f);
    const bad: [unknown, unknown, unknown][] = [
      ["motif_approval", DIGEST, COUNTS],
      [["lessons_review"], DIGEST, COUNTS],
      ["x".repeat(100_000), DIGEST, COUNTS],
      [KIND, DIGEST.toUpperCase(), COUNTS],
      [KIND, "ab", COUNTS],
      [KIND, null, COUNTS],
      ...[null, undefined, "7", [], [7, 6, 2], {}, { ...COUNTS, more: 1 }, { ...COUNTS, publish: "7" }, { ...COUNTS, publish: -1 }, { ...COUNTS, publish: 1.5 }, { ...COUNTS, publish: { toJSON: () => 7 } }, { ...COUNTS, toJSON: () => COUNTS }, new Date()].map((c): [unknown, unknown, unknown] => [KIND, DIGEST, c]),
    ];
    for (const [i, b] of bad.entries()) expect(await p.openConfirmation(cookie, ...b), String(i)).toEqual(NO);
    expect(await rows("owner_confirmations")).toEqual([]);
  });
});

describe("security: given no live Owner session, when any of the three is asked", () => {
  it("then a missing, forged, altered, signed-out, expired or unused cookie, a Visitor's and one that isn't a cookie at all get one identical answer", async () => {
    const f = fermata();
    const good = await ownerSession(f);
    const reference = await open(f, good.cookie);
    const [expired, idle, visitor, out] = [await ownerSession(f, { begun: 13 * H }), await ownerSession(f, { begun: 2 * H, seen: H + 1 }), await ownerSession(f, { subject: subjectId("Visitor") }), await ownerSession(f)];
    await post(f, "/oauth/grants/sign-out", out.cookie);
    const altered = `${OWNER_COOKIE}=${good.id.startsWith("A") ? "B" : "A"}${good.id.slice(1)}`;
    const answers = [];
    for (const c of [null, undefined, "", `${OWNER_COOKIE}=`, `${OWNER_COOKIE}=${random()}`, altered, good.id, expired.cookie, idle.cookie, visitor.cookie, out.cookie, 7, {}, [good.cookie]]) answers.push(...(await allThree(f, c, reference)));
    expect(answers).toEqual(answers.map(() => NO));
    expect(await rows("owner_confirmations")).toHaveLength(1);
  });

  it("then a header that carries anything beside that one cookie is refused, so the Grants page's cookie never needs to come along", async () => {
    const f = fermata();
    const { cookie } = await ownerSession(f);
    const grants = (await grantsSession(f)).cookie;
    expect(await ownerPages(f).session(cookie)).toMatchObject({ ok: true });
    for (const c of [`${cookie}; ${grants}`, `${grants}; ${cookie}`, `${cookie}; ${cookie}`, `${cookie};`, ` ${cookie}`, `${cookie} `, grants]) expect(await allThree(f, c, random()), c).toEqual([NO, NO, NO]);
  });

  it("then a reference that is missing, malformed or made up is refused as one that was used", async () => {
    const { f, cookie, reference } = await confirmed();
    for (const r of [undefined, null, "", random(), `${reference}A`, reference.slice(1), [reference], { reference }]) expect(await ownerPages(f).useConfirmation(cookie, KIND, r)).toEqual(NO);
    expect(await ownerPages(f).useConfirmation(cookie, KIND, reference)).toMatchObject({ ok: true });
  });
});

describe("security: given Lockdown, or the switch turned off", () => {
  it("when Lockdown turns on, then all three refuse for a session and a Confirmation made before it, also after the clear", async () => {
    const { f, cookie, reference } = await confirmed();
    await press();
    expect(await allThree(f, cookie, reference)).toEqual([NO, NO, NO]);
    await clear();
    expect(await allThree(f, cookie, reference)).toEqual([NO, NO, NO]);
  });

  it("when the switch is off, then all three refuse, also for a session and a Confirmation made while it was on, and nothing changes", async () => {
    const { cookie, reference } = await confirmed();
    const before = [await rows("owner_sessions"), await rows("owner_confirmations")];
    expect(await allThree(fermata({ OWNER_PAGES: "off" }), cookie, reference)).toEqual([NO, NO, NO]);
    expect([await rows("owner_sessions"), await rows("owner_confirmations")]).toEqual(before);
  });
});

describe("security: given a Fermata that can't answer", () => {
  it("when storage fails, a setting is missing or something throws, then the answer is the same refusal, and Fermata's log has a line for it", async () => {
    const { cookie, reference } = await confirmed();
    const throws = fermata();
    Object.defineProperty(throws.env, "DB", {
      get() {
        throw new Error(`down ${reference}`);
      },
    });
    const broken: [string, F][] = [
      ["owner_session_failed", fermata({ DB: without("owner_sessions") })],
      ["startup_refused", fermata({ SUBJECT_PEPPER: "" })],
      ["pages_unconfigured", fermata({ SIGN_IN_LINK_KEY: "" })],
      ["owner_pages_failed", throws],
    ];
    for (const [line, f] of broken) {
      const { result, lines } = await captured(() => allThree(f, cookie, reference));
      expect(result, line).toEqual([NO, NO, NO]);
      expect(lines.join("\n"), line).toContain(line);
      expect(lines.join("\n"), line).not.toContain(reference);
    }
    const { result, lines } = await captured(() => allThree(fermata({ DB: without("owner_confirmations") }), cookie, reference));
    expect(result).toEqual([expect.objectContaining({ ok: true }), NO, NO]);
    expect(lines.filter((l) => l.includes("owner_confirm_failed"))).toHaveLength(2);
  });

  it("then no session id, reference, digest or Scope is in a log line, whatever the answer", async () => {
    const { result: secrets, lines } = await captured(async () => {
      const { f, cookie, id, hash, reference } = await confirmed();
      await allThree(f, cookie, reference);
      await allThree(f, `${cookie}; x=1`, random());
      return [reference, id, hash, DIGEST, "echo:read"];
    });
    for (const secret of secrets) expect(lines.join("\n")).not.toContain(secret);
    expect(await events()).toContain("owner_confirmed");
  });
});

describe("given the deployed entrypoint", () => {
  it("then OwnerPages answers over a real binding, as a caller in another Worker sees it", async () => {
    const entry = exports["OwnerPages"] as Pick<OwnerPages, "session" | "openConfirmation" | "useConfirmation">;
    const f = fermata();
    const { cookie } = await ownerSession(f);
    expect(await entry.session(cookie)).toMatchObject({ ok: true, subjectId: OWNER });
    const made = await entry.openConfirmation(cookie, KIND, DIGEST, COUNTS);
    if (!made.ok) throw new Error("not opened");
    await db.prepare("UPDATE owner_confirmations SET confirmed_at = ?1").bind(now()).run();
    expect(await entry.useConfirmation(cookie, KIND, made.reference)).toEqual({ ok: true, kind: KIND, digest: DIGEST });
    expect(await entry.session("none")).toEqual(NO);
  });
});
