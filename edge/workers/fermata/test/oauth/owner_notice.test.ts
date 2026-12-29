// FER-0027 PR 1 (D-467): Fermata keeps what changed on the public blog and
// mails the Owner, at once or with the hourly run. The tests call the
// TokenAuthority's two methods as Cadence will, and the Worker's
// scheduled() directly. On real local D1, with a held clock.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { NOTICE_CLAIM_SECS, NOTICE_MAIL_EVERY_SECS, NOTICE_TOOLS, OPEN_NOTICE_DUE_SECS } from "../../src/domain/owner_notice/notice.ts";
import { TokenAuthority } from "../../src/shell/oauth/authority.ts";
import { backup } from "../../src/shell/backup.ts";
import { type D1Database, dueNotices } from "../../src/shell/storage/index.ts";
import { TEST_SENDER, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest, refusal, subjectId } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, recordingMail, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

const OWNER_EMAIL = identityOf("staging").ownerEmail;
const GRANT = "Grant_fixture-1";
const HOUR = 60 * 60;

type F = ReturnType<typeof fermataFor>;
type End = "nothing" | "changed" | "home_changed";
const now = () => Math.floor(Date.now() / 1000);
const later = (secs: number) => vi.setSystemTime(Date.now() + secs * 1000);
const useEnv = (f: F, key: string, value: unknown) => {
  (f.env as Record<string, unknown>)[key] = value;
};

let drawn = 0;
const newId = () => (++drawn).toString(16).padStart(32, "0");

/** One call to the authority, with what it left for after its answer done too. */
async function call<T>(f: F, use: (a: TokenAuthority) => Promise<T>): Promise<T> {
  const ctx = createExecutionContext();
  const answer = await use(new TokenAuthority(ctx, f.env));
  await waitOnExecutionContext(ctx);
  return answer;
}
async function open(f: F, tool = "fugue.publish_post", slug: string | null = "x", grant = GRANT): Promise<string> {
  const id = newId();
  expect(await call(f, (a) => a.openNotice(id, grant, tool, slug))).toBe(true);
  return id;
}
const settle = (f: F, id: string, end: End) => call(f, (a) => a.settleNotice(id, end));
async function change(f: F, tool?: string, slug?: string | null, end: End = "changed"): Promise<string> {
  const id = await open(f, tool, slug);
  expect(await settle(f, id, end)).toBe(true);
  return id;
}
/** Runs Fermata's scheduled handler as the hourly trigger would. */
async function cron(f: F): Promise<void> {
  const ctx = createExecutionContext();
  await f.app.scheduled({ scheduledTime: Date.now(), cron: "17 * * * *" }, f.env, ctx);
  await waitOnExecutionContext(ctx);
}
const granted = (name: string, grant = GRANT) =>
  db.prepare("INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) VALUES ('granted', ?1, ?2, 'client-fixture-1', ?3, 'fugue:write')").bind(subjectId("Owner"), grant, name).run();
/** A mail binding that says when a send began and waits to be let go. */
function slowMail() {
  const sent: { text: string }[] = [];
  let finish: () => void = () => undefined;
  const gate = new Promise<void>((r) => (finish = r));
  return {
    sent,
    finish,
    send: async (m: { text: string }) => {
      sent.push(m);
      await gate;
    },
  };
}

describe("given no mail about the blog in the last hour, when something on it changes", () => {
  it("then the Owner alone is mailed at once, with the connection's own name, and the notice is gone", async () => {
    const f = fermataFor();
    await granted("Claude");
    await change(f, "fugue.publish_page", "about-me", "home_changed");
    expect(f.mail.sent).toHaveLength(1);
    const m = f.mail.sent[0];
    expect(m?.to).toBe(OWNER_EMAIL);
    expect(m?.from).toBe(TEST_SENDER);
    expect(m?.subject).toBe("Your blog changed on Example Site (staging)");
    expect(m?.text).toContain('The Page "about-me" was published or changed. Your home page changed.\n  Path: /pages/about-me\n');
    expect(m?.text).toContain('Through: "Claude" (the name the app gave itself, not checked), connected ');
    expect(await rows("owner_notices")).toEqual([]);
    expect(await rows("owner_notice_mail")).toEqual([{ id: 1, claimed_at: null, sent_at: now() }]);
  });

  it("then each of the Tools Fermata has words for is told", async () => {
    for (const tool of NOTICE_TOOLS) {
      const f = fermataFor();
      await change(f, tool, "x");
      expect(f.mail.sent, tool).toHaveLength(1);
      later(NOTICE_MAIL_EVERY_SECS);
    }
  });

  it("then the settle answers before the mail has gone", async () => {
    const f = fermataFor();
    const id = await open(f);
    const mail = slowMail();
    useEnv(f, "SIGN_IN_MAIL", mail);
    const ctx = createExecutionContext();
    expect(await new TokenAuthority(ctx, f.env).settleNotice(id, "changed")).toBe(true);
    expect(await rows("owner_notices")).toHaveLength(1);
    mail.finish();
    await waitOnExecutionContext(ctx);
    expect(await rows("owner_notices")).toEqual([]);
  });

  it("then a slug that wasn't readable is told without a name", async () => {
    const f = fermataFor();
    await change(f, "fugue.unpublish_post", null);
    expect(f.mail.sent[0]?.text).toContain("A Post whose name can't be shown here was taken down.");
  });
});

describe("given a mail about the blog in the last hour, when more changes", () => {
  it("then nothing is mailed at once, and the next hourly run tells all of it in one mail", async () => {
    const f = fermataFor();
    await change(f, "fugue.publish_post", "first");
    for (const slug of ["second", "third"]) {
      later(60);
      await change(f, "fugue.publish_post", slug);
    }
    expect(f.mail.sent).toHaveLength(1);
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
    expect(f.mail.sent[1]?.text).toMatch(/"third"[\s\S]*"second"/);
    expect(f.mail.sent[1]?.text).not.toContain('"first"');
    expect(await rows("owner_notices")).toEqual([]);
  });

  it("then an hour after the last mail the next change is mailed at once again, and a second before not", async () => {
    const f = fermataFor();
    await change(f);
    later(NOTICE_MAIL_EVERY_SECS - 1);
    await change(f);
    expect(f.mail.sent).toHaveLength(1);
    later(1);
    await change(f);
    expect(f.mail.sent).toHaveLength(2);
  });

  it("security: a harmless change first, then another: the second is told by the next hourly run, not a day later", async () => {
    const f = fermataFor();
    await change(f, "fugue.publish_post", "harmless");
    later(1);
    await change(f, "fugue.withdraw_version", "real");
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
    expect(f.mail.sent[1]?.text).toContain('A stored version of the Post "real" was deleted for good.');
  });

  it("security: a change every few minutes for five hours makes at most two mails in any hour, and leaves none untold", async () => {
    const f = fermataFor();
    const at: number[] = [];
    useEnv(f, "SIGN_IN_MAIL", { send: async (m: unknown) => (at.push(now()), f.mail.sent.push(m as (typeof f.mail.sent)[number])) });
    for (let minute = 0; minute < 300; minute += 7) {
      await change(f, "fugue.publish_post", `m-${minute}`);
      if (minute % 60 < 7) await cron(f);
      later(7 * 60);
    }
    await cron(f);
    for (const t of at) expect(at.filter((u) => u >= t && u < t + HOUR).length).toBeLessThanOrEqual(2);
    const told = new Set(f.mail.sent.flatMap((m) => [...m.text.matchAll(/The Post "(m-\d+)"/g)].map((x) => x[1])));
    expect(told.size).toBe(43);
  });
});

describe("given a call that changed nothing", () => {
  it("then its notice goes, and neither the settle nor the hourly run mails anything", async () => {
    const f = fermataFor();
    const id = await open(f);
    expect(await settle(f, id, "nothing")).toBe(true);
    expect(await rows("owner_notices")).toEqual([]);
    later(OPEN_NOTICE_DUE_SECS);
    await cron(f);
    expect(f.mail.sent).toEqual([]);
    expect(await rows("owner_notice_mail")).toEqual([]);
  });

  it("then saying so again, or for a notice that was never stored, is no fault", async () => {
    const f = fermataFor();
    expect(await settle(f, newId(), "nothing")).toBe(true);
  });

  it("security: then a change that was already recorded isn't taken back by it", async () => {
    const f = fermataFor({ over: { SIGN_IN_MAIL: recordingMail({ code: "E_INTERNAL_SERVER_ERROR" }) } });
    const id = await change(f);
    await settle(f, id, "nothing");
    expect(await rows("owner_notices")).toHaveLength(1);
  });
});

describe("given a call whose end Cadence never learned", () => {
  it("then nothing is mailed while it may still be running, and after five minutes the hourly run says that it may have happened", async () => {
    const f = fermataFor();
    await open(f, "fugue.unpublish_page", "about-me");
    later(OPEN_NOTICE_DUE_SECS - 1);
    await cron(f);
    expect(f.mail.sent).toEqual([]);
    // Not even claimed, so a change that settles now is still mailed at once.
    expect(await rows("owner_notice_mail")).toEqual([]);
    later(1);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect(f.mail.sent[0]?.text).toContain("This may have happened (how it ended isn't known): The Page \"about-me\" was taken down. If it was your home page, that may have changed too.");
    expect(await rows("owner_notices")).toEqual([]);
  });

  it("then a settle that comes after it was told is refused, so Cadence logs it", async () => {
    const f = fermataFor();
    const id = await open(f);
    later(OPEN_NOTICE_DUE_SECS);
    await cron(f);
    expect(await settle(f, id, "changed")).toBe(false);
  });

  it("then a young open notice isn't told by another one's mail", async () => {
    const f = fermataFor();
    await open(f, "fugue.publish_post", "running");
    await change(f, "fugue.publish_post", "done");
    expect(f.mail.sent[0]?.text).not.toContain("running");
    expect(await rows("owner_notices")).toHaveLength(1);
  });
});

describe("given a mail that can't be sent", () => {
  it("then the notice is kept, the failure is logged with its code, and every hourly run tries until a mail has gone", async () => {
    const f = fermataFor();
    const working = f.env["SIGN_IN_MAIL"];
    useEnv(f, "SIGN_IN_MAIL", recordingMail({ code: "E_DAILY_LIMIT_EXCEEDED" }));
    const { lines } = await captured(() => change(f));
    expect(lines.filter((l) => l.includes("owner_notice_mail_failed") && l.includes("E_DAILY_LIMIT_EXCEEDED"))).toHaveLength(1);
    // The next hourly run may be only a minute away, and the claim is free for it.
    for (const wait of [60, HOUR, HOUR]) {
      later(wait);
      expect((await captured(() => cron(f))).lines.filter((l) => l.includes("owner_notice_mail_failed"))).toHaveLength(1);
      expect(await rows("owner_notices")).toHaveLength(1);
    }
    useEnv(f, "SIGN_IN_MAIL", working);
    later(HOUR);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
  });

  /** A mail binding that fails after it took the mail, as Email Service might. */
  const failingAfter = (tries: number[]) => ({
    send: async () => {
      tries.push(now());
      throw Object.assign(new Error("lost"), { code: "E_INTERNAL_SERVER_ERROR" });
    },
  });

  it("security: twenty changes while sends fail are one try at once, and with the hourly runs never more than two tries in an hour", async () => {
    const f = fermataFor();
    const tries: number[] = [];
    useEnv(f, "SIGN_IN_MAIL", failingAfter(tries));
    for (let i = 0; i < 20; i++) await change(f, "fugue.publish_post", `p-${i}`);
    expect(tries).toHaveLength(1);
    for (let minute = 0; minute < 300; minute += 6) {
      await change(f, "fugue.publish_post", `m-${minute}`);
      if (minute % 60 === 18) await cron(f);
      later(6 * 60);
    }
    expect(tries.length).toBeGreaterThanOrEqual(6);
    for (const t of tries) expect(tries.filter((u) => u >= t && u < t + HOUR).length).toBeLessThanOrEqual(2);
  });

  it("security: a mail that went, whose notices couldn't be deleted, isn't sent again by the next change", async () => {
    const f = fermataFor();
    const real = f.env["DB"] as D1Database;
    useEnv(f, "DB", new Proxy(real as object, { get: (t, k) => (k === "batch" ? async () => Promise.reject(new Error("D1 is down")) : typeof Reflect.get(t, k) === "function" ? (Reflect.get(t, k) as (...a: unknown[]) => unknown).bind(t) : Reflect.get(t, k)) }));
    for (const slug of ["one", "two", "three"]) await change(f, "fugue.publish_post", slug);
    expect(f.mail.sent).toHaveLength(1);
  });

  it("then a mail at once waits an hour after the failed try, to the second, and the hourly run doesn't", async () => {
    const f = fermataFor();
    const working = f.env["SIGN_IN_MAIL"];
    const tries: number[] = [];
    useEnv(f, "SIGN_IN_MAIL", failingAfter(tries));
    await change(f, "fugue.publish_post", "one");
    later(NOTICE_MAIL_EVERY_SECS - 1);
    await change(f, "fugue.publish_post", "two");
    expect(tries).toHaveLength(1);
    later(1);
    useEnv(f, "SIGN_IN_MAIL", working);
    await change(f, "fugue.publish_post", "three");
    expect(f.mail.sent).toHaveLength(1);
  });

  it("then a mail that failed doesn't count as the hour's for the hourly run", async () => {
    const f = fermataFor();
    const working = f.env["SIGN_IN_MAIL"];
    useEnv(f, "SIGN_IN_MAIL", recordingMail({}));
    await change(f, "fugue.publish_post", "one");
    useEnv(f, "SIGN_IN_MAIL", working);
    await change(f, "fugue.publish_post", "two");
    expect(f.mail.sent).toEqual([]);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect(f.mail.sent[0]?.text).toMatch(/"one"[\s\S]*"two"|"two"[\s\S]*"one"/);
  });

  it("when a run died during its send, then the claim ends by itself and a later run sends", async () => {
    const f = fermataFor();
    const id = await open(f);
    const mail = slowMail();
    useEnv(f, "SIGN_IN_MAIL", mail);
    const died = createExecutionContext();
    await new TokenAuthority(died, f.env).settleNotice(id, "changed");
    await vi.waitUntil(() => mail.sent.length === 1);
    const next = fermataFor();
    await cron(next);
    expect(next.mail.sent).toEqual([]);
    later(NOTICE_CLAIM_SECS + 1);
    await cron(next);
    expect(next.mail.sent).toHaveLength(1);
    mail.finish();
    await waitOnExecutionContext(died);
  });
});

describe("security: given senders that overlap", () => {
  it("when two changes settle at the same moment, then one mail goes at once, and nothing is lost", async () => {
    const f = fermataFor();
    const ids = [await open(f, "fugue.publish_post", "one"), await open(f, "fugue.publish_post", "two")];
    await Promise.all(ids.map((id) => settle(f, id, "changed")));
    expect(f.mail.sent).toHaveLength(1);
    await cron(f);
    const told = f.mail.sent.map((m) => m.text).join("\n");
    expect(told.match(/The Post "one"/g)).toHaveLength(1);
    expect(told.match(/The Post "two"/g)).toHaveLength(1);
  });

  it("when hourly runs overlap, then one mail goes", async () => {
    const f = fermataFor();
    await open(f);
    later(OPEN_NOTICE_DUE_SECS);
    await Promise.all([cron(f), cron(f), cron(f)]);
    expect(f.mail.sent).toHaveLength(1);
  });

  it("when a notice settles during a send, then it is kept for the next mail, also one that the mail just told as unsure", async () => {
    const f = fermataFor();
    const late = await open(f, "fugue.publish_post", "late");
    later(OPEN_NOTICE_DUE_SECS);
    const fresh = await open(f, "fugue.publish_post", "fresh");
    const working = f.env["SIGN_IN_MAIL"];
    const mail = slowMail();
    useEnv(f, "SIGN_IN_MAIL", mail);
    const run = cron(f);
    await vi.waitUntil(() => mail.sent.length === 1);
    expect(mail.sent[0]?.text).toContain(`isn't known): The Post "late"`);
    for (const id of [late, fresh]) expect(await settle(f, id, "changed")).toBe(true);
    mail.finish();
    await run;
    expect((await rows("owner_notices")).map((r) => r["slug"])).toEqual(["late", "fresh"]);
    useEnv(f, "SIGN_IN_MAIL", working);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect(f.mail.sent[0]?.text).not.toContain("may have happened");
  });
});

describe("security: given Lockdown is on", () => {
  it("then a change that had begun is still recorded and mailed, at once and by the hourly run", async () => {
    const f = fermataFor();
    const before = [await open(f, "fugue.publish_post", "one"), await open(f, "fugue.publish_post", "two")] as const;
    await db.prepare("INSERT INTO lockdown_events (state, via, alerted_at) VALUES ('on', 'web', unixepoch() + 1)").run();
    expect(await settle(f, before[0], "changed")).toBe(true);
    expect(f.mail.sent).toHaveLength(1);
    expect(await settle(f, before[1], "changed")).toBe(true);
    await cron(f);
    expect(f.mail.sent.filter((m) => m.subject.startsWith("Your blog changed"))).toHaveLength(2);
  });
});

describe("security: given anything but a well-formed notice", () => {
  it("then it isn't stored, and the answer is no", async () => {
    const f = fermataFor();
    const id = newId();
    const bad: readonly (readonly unknown[])[] = [
      [id, GRANT, "fugue.draft_post", "x"],
      [id, GRANT, "tonic.publish_profile", "x"],
      [id, GRANT, "constructor", "x"],
      [id, GRANT, "fugue.publish_post", "Not A Slug"],
      [id, GRANT, "fugue.publish_post", "a--b"],
      [id, GRANT, "fugue.publish_post", undefined],
      [id, GRANT, "fugue.publish_post", ["x"]],
      [id, "a grant", "fugue.publish_post", "x"],
      [id, null, "fugue.publish_post", "x"],
      [id.toUpperCase().replace(/0/g, "G"), GRANT, "fugue.publish_post", "x"],
      [id.slice(1), GRANT, "fugue.publish_post", "x"],
      [7, GRANT, "fugue.publish_post", "x"],
    ];
    for (const [i, g, t, s] of bad) expect(await call(f, (a) => a.openNotice(i, g, t, s)), JSON.stringify([i, g, t, s])).toBe(false);
    expect(await rows("owner_notices")).toEqual([]);
  });

  it("then an id that is already there is refused and changes nothing", async () => {
    const f = fermataFor();
    const id = await open(f, "fugue.unpublish_post", "first");
    expect(await call(f, (a) => a.openNotice(id, GRANT, "fugue.publish_post", "second"))).toBe(false);
    expect((await rows("owner_notices")).map((r) => r["slug"])).toEqual(["first"]);
  });

  it("then an end it doesn't know, or a change to a notice that isn't there, is refused", async () => {
    const f = fermataFor();
    const id = await open(f);
    for (const end of ["done", "", null, undefined, true]) expect(await call(f, (a) => a.settleNotice(id, end))).toBe(false);
    expect(await settle(f, newId(), "changed")).toBe(false);
    expect(await call(f, (a) => a.settleNotice("x", "changed"))).toBe(false);
    expect(f.mail.sent).toEqual([]);
    expect((await rows("owner_notices"))[0]?.["changed_at"]).toBeNull();
  });
});

describe("security: given Fermata's store can't answer", () => {
  const down = { prepare: () => { throw new Error("d1 down"); }, batch: () => Promise.reject(new Error("d1 down")) };

  it("then opening and settling say no, and each is logged as a problem", async () => {
    const f = fermataFor();
    const id = await open(f);
    useEnv(f, "DB", down);
    const opened = await captured(() => call(f, (a) => a.openNotice(newId(), GRANT, "fugue.publish_post", "x")));
    const settled = await captured(() => settle(f, id, "changed"));
    for (const r of [opened, settled]) {
      expect(r.result).toBe(false);
      expect(r.lines.filter((l) => l.includes("owner_notice_failed"))).toHaveLength(1);
    }
  });

  it("then an hourly run logs it, and the retention run still runs", async () => {
    const f = fermataFor();
    await db.prepare("DROP TABLE owner_notices").run();
    const { lines } = await captured(() => cron(f));
    expect(lines.some((l) => l.includes("owner_notice_failed"))).toBe(true);
    expect(lines.some((l) => l.includes("retention_ran"))).toBe(true);
  });

  it("then a Fermata that refused to start stores nothing and says no", async () => {
    const f = fermataFor({ over: { OWNER_EMAIL: undefined } });
    expect(await call(f, (a) => a.openNotice(newId(), GRANT, "fugue.publish_post", "x"))).toBe(false);
    expect(await call(f, (a) => a.settleNotice(newId(), "nothing"))).toBe(false);
    expect(await rows("owner_notices")).toEqual([]);
  });
});

describe("security: given any notice, when it is stored, told or fails", () => {
  it("then no line holds its slug, Grant id or notice id, and the mail holds no id", async () => {
    const f = fermataFor();
    await granted("Claude");
    const id = newId();
    const { lines } = await captured(async () => {
      await call(f, (a) => a.openNotice(id, GRANT, "fugue.publish_post", "secret-slug"));
      const working = f.env["SIGN_IN_MAIL"];
      useEnv(f, "SIGN_IN_MAIL", recordingMail({ code: "E_INTERNAL_SERVER_ERROR", message: `secret-slug ${GRANT}` }));
      await settle(f, id, "changed");
      useEnv(f, "SIGN_IN_MAIL", working);
      await cron(f);
      await call(f, (a) => a.openNotice(id, GRANT, "fugue.publish_post", "Bad secret-slug"));
      await settle(f, id, "changed");
    });
    expect(f.mail.sent).toHaveLength(1);
    expect(lines.length).toBeGreaterThan(0);
    for (const hidden of ["secret-slug", GRANT, id, OWNER_EMAIL]) expect(lines.join("\n")).not.toContain(hidden);
    for (const hidden of [GRANT, id, subjectId("Owner"), OWNER_EMAIL]) expect(f.mail.sent[0]?.text).not.toContain(hidden);
  });
});

describe("given the store", () => {
  it("then a Tool this code has no words for is left for code that has, and stops no other", async () => {
    const f = fermataFor();
    await db.prepare("INSERT INTO owner_notices (id, grant_id, tool, opened_at, changed_at) VALUES (?1, ?2, 'tonic.publish_profile', 1, 1)").bind(newId(), GRANT).run();
    await cron(f);
    expect(f.mail.sent).toEqual([]);
    expect(await rows("owner_notice_mail")).toEqual([]);
    await change(f);
    expect(f.mail.sent).toHaveLength(1);
    expect((await rows("owner_notices")).map((r) => r["tool"])).toEqual(["tonic.publish_profile"]);
  });

  it("security: then what one mail takes in is bounded, deletions first, and the rest waits", async () => {
    const f = fermataFor({ over: { SIGN_IN_MAIL: recordingMail({}) } });
    for (const [tool, slug] of [["fugue.publish_post", "p"], ["fugue.unpublish_page", "d"], ["fugue.withdraw_version", "v"]] as const) await change(f, tool, slug);
    const due = await dueNotices(db as D1Database, NOTICE_TOOLS, 0, 2);
    expect(due.ok && due.value.map((n) => n.slug)).toEqual(["v", "d"]);
  });

  it("security: then raw SQL can't store a row of another shape, or a second row for the mail", async () => {
    const insert = (id: unknown, grant: unknown, tool: unknown, slug: unknown, home = 0) =>
      db.prepare("INSERT INTO owner_notices (id, grant_id, tool, slug, opened_at, home_moved) VALUES (?1, ?2, ?3, ?4, 1, ?5)").bind(id, grant, tool, slug, home).run();
    const id = newId();
    for (const row of [["x", GRANT, "a.b", "x"], [id, "a grant", "a.b", "x"], [id, GRANT, "A", "x"], [id, GRANT, "a.b", "a.b"], [id, GRANT, "a.b", "x".repeat(65)], [id, GRANT, "a.b", ""]] as const)
      expect(String(await refusal(() => insert(row[0], row[1], row[2], row[3]))), JSON.stringify(row)).toContain("CHECK constraint failed");
    expect(String(await refusal(() => insert(id, GRANT, "a.b", "x", 2)))).toContain("CHECK constraint failed");
    expect(String(await refusal(() => db.prepare("INSERT INTO owner_notice_mail (id) VALUES (2)").run()))).toContain("CHECK constraint failed");
  });

  it("then neither table is in the nightly copy, and both are declared", () => {
    const d1 = backup.stores.find((s) => s.kind === "d1");
    for (const t of ["owner_notices", "owner_notice_mail"]) {
      expect(d1?.kind === "d1" && d1.tables).not.toContain(t);
      expect(d1?.leftOut).toHaveProperty(t);
    }
  });
});
