// FER-0019 PR 1 (D-441): the owner_held_requests table keeps itself honest.
// A request begins open in a verified session, only its counts rise, and it
// ends once. Raw SQL here is the SQL a stray change or an attacker with D1
// access would issue.
import { MAX_INBOX_MAILS, MAX_INBOX_TRIES, heldRequestState } from "@polyphony/counterpoint";
import { beforeEach, describe, expect, it } from "vitest";
import { type NewHeldRequest, countInboxMail, countInboxTry, endHeldRequest, finishHeldRequest, holdRequest, readHeldRequest } from "../../src/shell/storage/owner_held_requests.ts";
import { d1Now, db, freshStorePerTest, refusal, rows, subjectId, tokenHash } from "./fixtures.ts";

freshStorePerTest();

const OWNER = subjectId("Owner");
const SESSION = tokenHash(1);
const OTHER = tokenHash(2);
const FP = tokenHash(90);
const CODE = tokenHash(50);
const id = (n: number) => tokenHash(n).slice(32);
const session = (hash: string, verified = 1, owner = OWNER) => db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, 1000, ?3)").bind(hash, owner, verified).run();
const lockdown = (state: "on" | "off") => db.prepare("INSERT INTO lockdown_events (state, via) VALUES (?1, 'cli')").bind(state).run();
const run = (statements: ReturnType<typeof holdRequest>) => {
  if (statements === null) throw new Error("the values are well formed");
  return db.batch([...statements]);
};
const request = (over: Partial<NewHeldRequest> = {}): NewHeldRequest => ({ id: id(10), sessionHash: SESSION, codeHash: CODE, owner: OWNER, purpose: "authenticator", beganWith: "totp", fingerprint: FP, now: 1000, ...over });
const hold = (over: Partial<NewHeldRequest> = {}) => run(holdRequest(db, request(over)));
const finish = (over: { id?: string; sessionHash?: string; codeHash?: string; enrolmentId?: string | null; now?: number } = {}) => run(finishHeldRequest(db, { id: id(10), sessionHash: SESSION, codeHash: CODE, enrolmentId: id(70), now: 1100, ...over }));
const set = (what: string) => db.prepare(`UPDATE owner_held_requests SET ${what}`).run();
const KEY = { id: id(10), sessionHash: SESSION };

beforeEach(async () => {
  await session(SESSION);
});

describe("security: given a Held owner request's row", () => {
  const insert = (over: Record<string, unknown> = {}, verb = "INSERT") => {
    const row = { request_id: id(10), code_hash: CODE, owner_subject: OWNER, session_hash: SESSION, purpose: "authenticator", began_with: "totp", replaces_fp: FP, lockdown_mark: 0, created_at: 1000, mails: 1, tries: 0, used_at: null, enrolment_id: null, ...over };
    return db.prepare(`${verb} INTO owner_held_requests (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((_, i) => `?${i + 1}`).join(", ")})`).bind(...Object.values(row)).run();
  };

  it("when it begins, then a malformed value, an ended or counted one, or a session that isn't the Owner's verified one is refused", async () => {
    await session(OTHER, 0);
    await session(tokenHash(3), 1, subjectId("Visitor"));
    for (const bad of [
      { request_id: "raw" },
      { code_hash: "ABCD2345" },
      { owner_subject: "someone" },
      { purpose: "" },
      { purpose: "New" },
      { began_with: "" },
      { replaces_fp: "" },
      { lockdown_mark: -1 },
      { created_at: -1 },
      { mails: 0 },
      { mails: 2 },
      { tries: 1 },
      { used_at: 1000 },
      { enrolment_id: id(70) },
      { session_hash: tokenHash(4) },
      { session_hash: OTHER },
      { session_hash: tokenHash(3) },
      { created_at: (await d1Now()) + 310 },
    ])
      await refusal(() => insert(bad));
    expect(await rows("owner_held_requests")).toEqual([]);
    // A later purpose, or a step begun another way, needs no new table: Counterpoint holds both lists, and a read asks them.
    await insert({ purpose: "passkey", began_with: "passkey" });
  });

  it("when another is written over it, or beside it while it is open, then it is refused", async () => {
    await session(OTHER);
    await insert();
    for (const verb of ["INSERT", "INSERT OR REPLACE"]) for (const over of [{ session_hash: OTHER }, { request_id: id(11) }]) await refusal(() => insert({ ...over, code_hash: tokenHash(51) }, verb));
    expect(await rows("owner_held_requests")).toMatchObject([{ session_hash: SESSION, code_hash: CODE }]);
  });

  it("when anything fixed changes, a count falls, or a code changes without a mail, then it is refused", async () => {
    await insert();
    await set("tries = 2, mails = 2");
    const refused = async (all: readonly string[]) => {
      for (const s of all) await refusal(() => set(s));
    };
    const fixed = [`request_id = '${id(11)}'`, `owner_subject = '${subjectId("Visitor")}'`, `session_hash = '${OTHER}'`, "purpose = 'backup_codes'", "began_with = 'backup'", `replaces_fp = '${tokenHash(91)}'`, "lockdown_mark = 1", "created_at = 1001"];
    await refused([...fixed, "tries = 1", "mails = 1", "tries = 6", "mails = 4", `code_hash = '${tokenHash(51)}'`, `enrolment_id = '${id(70)}'`, `used_at = ${(await d1Now()) + 310}`]);
    await set(`mails = 3, code_hash = '${tokenHash(51)}'`);
    await set(`used_at = 1100, enrolment_id = '${id(70)}'`);
    await refused([...fixed, "used_at = 1101", "used_at = NULL", "used_at = NULL, enrolment_id = NULL", "enrolment_id = NULL", "tries = 3", "used_at = used_at"]);
    expect(await rows("owner_held_requests")).toMatchObject([{ used_at: 1100, enrolment_id: id(70), tries: 2, mails: 3 }]);
  });
});

describe("given the statements that hold a request", () => {
  it("then the session's open one is read back as Counterpoint takes it, and never the code's hash", async () => {
    await hold();
    const read = await readHeldRequest(db, SESSION);
    expect(read).toEqual({
      ok: true,
      value: { id: id(10), purpose: "authenticator", beganWith: "totp", mails: 1, row: { createdAt: 1000, used: false, tries: 0, mark: 0, fingerprint: FP }, lockdown: { newest: null, since: null, mark: null } },
    });
    expect(await readHeldRequest(db, OTHER)).toEqual({ ok: true, value: null });
    await hold({ id: id(11), purpose: "backup_codes", beganWith: "backup" });
    expect(await readHeldRequest(db, SESSION)).toMatchObject({ value: { purpose: "backup_codes", beganWith: "backup" } });
  });

  for (const [what, column] of [["purpose", "purpose"], ["way it began", "began_with"]] as const)
    it(`security: when a row's ${what} isn't on Counterpoint's list, then the read refuses it, and asking again ends it`, async () => {
      const values = { purpose: "authenticator", began_with: "totp", [column]: "passkey" };
      await db.prepare("INSERT INTO owner_held_requests (request_id, code_hash, owner_subject, session_hash, purpose, began_with, replaces_fp, lockdown_mark, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 1000)").bind(id(9), CODE, OWNER, SESSION, values.purpose, values.began_with, FP).run();
      expect(await readHeldRequest(db, SESSION)).toEqual({ ok: false, error: { code: "invalid" } });
      await hold({ now: 1010 });
      expect(await readHeldRequest(db, SESSION)).toMatchObject({ ok: true, value: { id: id(10) } });
    });

  it("when the session asks again, for either purpose, then the earlier one ends; another session's stays open", async () => {
    await session(OTHER);
    await hold({ id: id(20), sessionHash: OTHER });
    await hold();
    await hold({ id: id(11), purpose: "backup_codes", now: 1010 });
    expect((await rows("owner_held_requests")).map((r) => [r["request_id"], r["used_at"]])).toEqual([[id(10), 1010], [id(20), null], [id(11), null]]);
  });

  it("security: when the session was signed out or isn't verified, then the batch fails and nothing else in it happens", async () => {
    await session(OTHER, 0);
    for (const sessionHash of [OTHER, tokenHash(3)]) {
      const held = holdRequest(db, request({ sessionHash }));
      if (held === null) throw new Error("well formed");
      await refusal(() => db.batch([db.prepare("INSERT INTO owner_totp_state (owner_subject, last_used_step) VALUES (?1, 1)").bind(OWNER), ...held]));
    }
    expect([await rows("owner_held_requests"), await rows("owner_totp_state")]).toEqual([[], []]);
  });

  it("security: then the insert itself takes the newest press, so one before it counts and one after it outranks it, also once Lockdown is off", async () => {
    const state = async () => {
      const read = await readHeldRequest(db, SESSION);
      if (!read.ok || read.value === null) throw new Error("open");
      return heldRequestState(read.value.row, FP, read.value.lockdown, 1010);
    };
    await lockdown("on");
    await hold();
    expect(await state()).toEqual({ ok: true, value: "Open" });
    await lockdown("off");
    expect(await state()).toEqual({ ok: true, value: "Open" });
    await lockdown("on");
    expect(await state()).toEqual({ ok: true, value: "LockedSince" });
    await lockdown("off");
    expect(await state()).toEqual({ ok: true, value: "LockedSince" });
  });
});

describe("security: given the statement that counts a try", () => {
  it("when ten come at once, then five are counted, each with its own count", async () => {
    await hold();
    const all = await Promise.all(Array.from({ length: 10 }, () => countInboxTry(db, KEY, MAX_INBOX_TRIES)));
    expect(all.flatMap((r) => (r.ok && r.value !== null ? [r.value.tries] : [])).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(await countInboxTry(db, KEY, MAX_INBOX_TRIES)).toEqual({ ok: true, value: null });
  });

  it("when it is asked from another session, or the request has ended, then nothing is counted", async () => {
    await session(OTHER);
    await hold();
    expect(await countInboxTry(db, { ...KEY, sessionHash: OTHER }, MAX_INBOX_TRIES)).toEqual({ ok: true, value: null });
    expect(await endHeldRequest(db, { ...KEY, sessionHash: OTHER }, 1005)).toEqual({ ok: true, value: false });
    expect(await countInboxTry(db, KEY, MAX_INBOX_TRIES)).toEqual({ ok: true, value: { tries: 1, codeHash: CODE } });
    expect(await endHeldRequest(db, KEY, 1010)).toEqual({ ok: true, value: true });
    expect(await countInboxTry(db, KEY, MAX_INBOX_TRIES)).toEqual({ ok: true, value: null });
    expect(await endHeldRequest(db, KEY, 1011)).toEqual({ ok: true, value: false });
    expect(await rows("owner_held_requests")).toMatchObject([{ tries: 1, used_at: 1010 }]);
  });
});

describe("security: given the statement that counts another mail", () => {
  it("when ten come at once, then two are counted beside the first mail, the code is the last one's, and the time and the tries stay", async () => {
    await hold();
    await countInboxTry(db, KEY, MAX_INBOX_TRIES);
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => countInboxMail(db, KEY, tokenHash(60 + i), MAX_INBOX_MAILS)));
    expect(all.filter((r) => r.ok && r.value)).toHaveLength(2);
    expect(all.every((r) => r.ok)).toBe(true);
    const [row] = await rows("owner_held_requests");
    expect(row).toMatchObject({ mails: 3, tries: 1, created_at: 1000, used_at: null });
    expect(all.flatMap((r, i) => (r.ok && r.value ? [tokenHash(60 + i)] : []))).toContain(row?.["code_hash"]);
  });

  it("when it is asked from another session, the request has ended, or a value is malformed, then nothing is counted and the code stays", async () => {
    await session(OTHER);
    await hold();
    expect(await countInboxMail(db, { ...KEY, sessionHash: OTHER }, tokenHash(51), MAX_INBOX_MAILS)).toEqual({ ok: true, value: false });
    for (const bad of [await countInboxMail(db, KEY, "ABCD2345", MAX_INBOX_MAILS), await countInboxMail(db, KEY, tokenHash(51), 0), await countInboxMail(db, { ...KEY, id: "raw" }, tokenHash(51), MAX_INBOX_MAILS)]) expect(bad).toEqual({ ok: false, error: { code: "invalid" } });
    await endHeldRequest(db, KEY, 1010);
    expect(await countInboxMail(db, KEY, tokenHash(51), MAX_INBOX_MAILS)).toEqual({ ok: true, value: false });
    expect(await rows("owner_held_requests")).toMatchObject([{ mails: 1, code_hash: CODE }]);
  });
});

describe("security: given the statements that use a request up", () => {
  it("then it ends with what it made and an Audit entry, and so does every other open request of the Owner's and no one else's", async () => {
    await session(OTHER);
    await session(tokenHash(3), 1, subjectId("Visitor"));
    await hold();
    await hold({ id: id(11), sessionHash: OTHER, purpose: "backup_codes" });
    await hold({ id: id(12), sessionHash: tokenHash(3), owner: subjectId("Visitor") });
    await finish();
    expect((await rows("owner_held_requests")).map((r) => [r["request_id"], r["used_at"], r["enrolment_id"]])).toEqual([[id(10), 1100, id(70)], [id(11), 1100, null], [id(12), null, null]]);
    expect(await rows("audit_log")).toMatchObject([{ event: "owner_inbox_code_used", subject_id: OWNER }]);
  });

  it("when it is used twice, also at the same moment, then one batch holds and the other makes nothing", async () => {
    await hold();
    const both = await Promise.allSettled([finish(), finish({ enrolmentId: id(71) })]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await refusal(() => finish({ enrolmentId: null }));
    expect(await rows("audit_log")).toHaveLength(1);
  });

  const lockdowns: readonly (readonly [string, readonly ("on" | "off")[], readonly ("on" | "off")[]])[] = [
    ["during Lockdown, and finished during it", ["on"], []],
    ["during Lockdown, and finished once it is off", ["on"], ["off"]],
    ["after a Lockdown that is off again", ["on", "off"], []],
    ["after the second of two Lockdowns", ["on", "off", "on", "off"], []],
  ];
  for (const [when, before, after] of lockdowns)
    it(`when the request was made ${when}, then its state is Open and it finishes, so the Owner can recover`, async () => {
      for (const state of before) await lockdown(state);
      await hold();
      for (const state of after) await lockdown(state);
      const read = await readHeldRequest(db, SESSION);
      if (!read.ok || read.value === null) throw new Error("open");
      expect(heldRequestState(read.value.row, FP, read.value.lockdown, 1100)).toEqual({ ok: true, value: "Open" });
      await finish();
      expect(await rows("owner_held_requests")).toMatchObject([{ used_at: 1100, enrolment_id: id(70) }]);
      expect(await rows("audit_log")).toMatchObject([{ event: "owner_inbox_code_used", subject_id: OWNER }]);
    });

  const cases: readonly (readonly [string, () => Promise<unknown>, Parameters<typeof finish>[0]])[] = [
    ["its session signed out", () => db.prepare("DELETE FROM grants_sessions").run(), {}],
    ["its session is no longer verified", async () => [await db.prepare("DELETE FROM grants_sessions").run(), await session(SESSION, 0)], {}],
    ["Lockdown was pressed", () => lockdown("on"), {}],
    ["Lockdown was pressed and cleared", async () => [await lockdown("on"), await lockdown("off")], {}],
    ["a newer code was mailed", () => set(`mails = 2, code_hash = '${tokenHash(51)}'`), {}],
    ["it was ended", () => endHeldRequest(db, KEY, 1050), {}],
    ["its row is gone", () => db.prepare("DELETE FROM owner_held_requests").run(), {}],
    ["another session asks", () => session(OTHER), { sessionHash: OTHER }],
  ];
  for (const [what, before, over] of cases)
    it(`when ${what} since it was read, then the batch fails and nothing in it happens`, async () => {
      await hold();
      await before();
      const was = await rows("owner_held_requests");
      await refusal(() => finish(over));
      expect(await rows("owner_held_requests")).toEqual(was);
      expect(await rows("audit_log")).toEqual([]);
    });

  it("when a value is malformed, then there is no statement and nothing is read or counted", async () => {
    expect(holdRequest(db, request({ codeHash: "ABCD2345" }))).toBeNull();
    expect(holdRequest(db, request({ fingerprint: "" }))).toBeNull();
    expect(holdRequest(db, request({ purpose: "passkey" as "authenticator" }))).toBeNull();
    expect(holdRequest(db, request({ beganWith: "passkey" as "totp" }))).toBeNull();
    expect(finishHeldRequest(db, { ...KEY, codeHash: CODE, enrolmentId: "x", now: 1 })).toBeNull();
    for (const r of [await readHeldRequest(db, "raw"), await countInboxTry(db, { ...KEY, id: "raw" }, 5), await countInboxTry(db, KEY, 0), await endHeldRequest(db, KEY, 0.5)]) expect(r).toEqual({ ok: false, error: { code: "invalid" } });
  });
});
