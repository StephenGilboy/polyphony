// The Owner's alert about a jump in Sign-in mail (threat model B18): the
// hourly cron counts the links the last hour made and mails OWNER_EMAIL,
// at most once a day, and tries again after a failed send. The test calls
// the Worker's scheduled() directly. On real local D1.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { JUMP_FLOOR, JUMP_TIMES } from "../../src/domain/sign_in/volume.ts";
import { insertSignInLink, insertSignInLinkUnderLimit } from "../../src/shell/storage/index.ts";
import { TEST_SENDER, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { email, freshStorePerTest, tokenHash } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, recordingMail, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

const OWNER_EMAIL = identityOf("staging").ownerEmail;
const HOUR = 60 * 60;
const LIMIT = 6;
const LINE = JUMP_TIMES * LIMIT;

type F = ReturnType<typeof fermataFor>;
const now = () => Math.floor(Date.now() / 1000);
const later = (secs: number) => vi.setSystemTime(Date.now() + secs * 1000);
const fermata = (over: Record<string, unknown> = {}, count = LIMIT): F => fermataFor({ over: { FERMATA_SIGN_IN_LIMITS: JSON.stringify({ per_email: { count, window_seconds: 600 } }), ...over } });

let made = 0;
/** Links made at one time, each to its own address unless `to` names one. */
async function links(n: number, at = now(), to?: string): Promise<void> {
  for (let i = 0; i < n; i++) {
    made += 1;
    const r = await insertSignInLink(db, { tokenHash: tokenHash(made), email: to ?? email(`person${made}`), createdAt: at });
    if (!r.ok) throw new Error(r.error.code);
  }
}

/** Runs Fermata's scheduled handler as the hourly trigger would. */
async function cron(f: F): Promise<void> {
  const ctx = createExecutionContext();
  await f.app.scheduled({ scheduledTime: Date.now(), cron: "17 * * * *" }, f.env, ctx);
  await waitOnExecutionContext(ctx);
}

const useMail = (f: F, binding: unknown) => {
  (f.env as Record<string, unknown>)["SIGN_IN_MAIL"] = binding;
};

describe("given an hour's Sign-in mail", () => {
  it("when it is a jump, then the Owner alone is mailed, once, with the counts", async () => {
    const f = fermata();
    await links(LINE - 3);
    await links(3, now(), email("again"));
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    const m = f.mail.sent[0];
    expect(m?.to).toBe(OWNER_EMAIL);
    expect(m?.from).toBe(TEST_SENDER);
    expect(m?.subject).toBe("Unusual number of sign-in emails from Example Site (staging)");
    expect(m?.text).toContain(`Emails: ${LINE}, for ${LINE - 2} different addresses`);
    expect(m?.text).toContain("in the last hour");
  });

  it("when it is one link short of a jump, then nobody is mailed", async () => {
    const f = fermata();
    await links(LINE - 1);
    await cron(f);
    expect(f.mail.sent).toEqual([]);
    expect(await rows("sign_in_volume_alert")).toEqual([]);
  });

  it("when the per-email limit is very low, then ordinary use under the floor mails nobody", async () => {
    const f = fermata({}, 1);
    await links(JUMP_FLOOR - 1);
    await cron(f);
    expect(f.mail.sent).toEqual([]);
    await links(1);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
  });

  it("when the links are older than an hour, then they don't count", async () => {
    const f = fermata();
    await links(LINE, now() - HOUR);
    await links(LINE - 1);
    await cron(f);
    expect(f.mail.sent).toEqual([]);
  });

  it("when a limit held links back, then those don't count: no mail went out for them", async () => {
    const f = fermata();
    for (let i = 0; i < LINE * 2; i++) {
      made += 1;
      await insertSignInLinkUnderLimit(db, { tokenHash: tokenHash(made), email: email("one"), createdAt: now() }, { authQuery: "a=b", browserHash: tokenHash(1) }, { count: LIMIT, since: now() - 600 });
    }
    expect(await rows("sign_in_links")).toHaveLength(LIMIT);
    await cron(f);
    expect(f.mail.sent).toEqual([]);
  });
});

describe("given a jump that keeps going", () => {
  it("when the cron runs every hour, then the Owner gets one mail a day", async () => {
    const f = fermata();
    for (let h = 0; h < 24; h++) {
      await links(LINE);
      await cron(f);
      later(HOUR);
    }
    expect(f.mail.sent).toHaveLength(1);
    await links(LINE);
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
  });

  it("security: when runs overlap, then the Owner gets one mail", async () => {
    const f = fermata();
    await links(LINE);
    await Promise.all([cron(f), cron(f), cron(f)]);
    expect(f.mail.sent).toHaveLength(1);
  });
});

describe("given a jump whose alert is on its way", () => {
  it("security: when another run starts during its send, then the Owner still gets one mail", async () => {
    const f = fermata();
    await links(LINE);
    let sends = 0;
    let finish: () => void = () => undefined;
    const sending = new Promise<void>((r) => (finish = r));
    useMail(f, {
      send: async () => {
        sends += 1;
        await sending;
      },
    });
    const first = cron(f);
    await vi.waitUntil(() => sends === 1);
    const second = cron(f);
    // The second run ends by itself, unless it is sending too; then its send is already counted.
    await Promise.race([second, new Promise((r) => setTimeout(r, 2000))]);
    finish();
    await Promise.all([first, second]);
    expect(sends).toBe(1);
    // Both are the first run's own time: waitUntil moves the held clock, so the test's could be a second off.
    const row = (await rows("sign_in_volume_alert"))[0];
    expect(row?.["sent_at"]).not.toBeNull();
    expect(row?.["sent_at"]).toBe(row?.["counted_at"]);
  });
});

describe("given a jump whose alert couldn't be sent", () => {
  it("when the limits can't be read by the next run, then that run still sends it", async () => {
    const f = fermata({ SIGN_IN_MAIL: recordingMail({ code: "E_INTERNAL_SERVER_ERROR" }) });
    await links(LINE);
    await cron(f);
    later(HOUR);
    const next = fermata({ FERMATA_SIGN_IN_LIMITS: "{}" });
    await cron(next);
    expect(next.mail.sent).toHaveLength(1);
  });

  it("when the next hour is quiet, then that run still sends it, and the day starts from there", async () => {
    const f = fermata();
    const working = f.env["SIGN_IN_MAIL"];
    await links(LINE);
    useMail(f, recordingMail({ code: "E_DAILY_LIMIT_EXCEEDED" }));
    await cron(f);
    expect((await rows("sign_in_volume_alert"))[0]?.["sent_at"]).toBeNull();
    useMail(f, working);
    later(HOUR);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect(f.mail.sent[0]?.text).toContain(`Emails: ${LINE}, for ${LINE} different addresses`);
    expect(f.mail.sent[0]?.text).toContain("in one hour");
    later(23 * HOUR);
    await links(LINE);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    later(HOUR);
    await links(LINE);
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
  });

  it("when a run died after claiming it, then the next hour's run sends it", async () => {
    const f = fermata();
    await links(LINE);
    useMail(f, { send: () => new Promise(() => undefined) });
    await Promise.race([cron(f), vi.waitUntil(async () => (await rows("sign_in_volume_alert"))[0]?.["claimed_at"] != null)]);
    const next = fermata();
    later(HOUR);
    await cron(next);
    expect(next.mail.sent).toHaveLength(1);
  });

  it("then the failure is logged as a problem with its code, so the Worker errors alert picks it up", async () => {
    const f = fermata({ SIGN_IN_MAIL: recordingMail({ code: "E_DAILY_LIMIT_EXCEEDED" }) });
    await links(LINE);
    const { lines } = await captured(() => cron(f));
    expect(lines.filter((l) => l.includes("owner_alert_mail_failed") && l.includes("E_DAILY_LIMIT_EXCEEDED"))).toHaveLength(1);
  });
});

describe("given what a stranger typed and the Owner's settings", () => {
  it("security: then the mail, the row and the log hold no address, and the log and row no line or limit", async () => {
    const f = fermata();
    await links(LINE + 3, now(), email("victim"));
    const { lines } = await captured(() => cron(f));
    expect(f.mail.sent).toHaveLength(1);
    expect(JSON.stringify([f.mail.sent, await rows("sign_in_volume_alert"), lines])).not.toContain("victim");
    const jumped = lines.filter((l) => l.includes("sign_in_volume_jumped"));
    expect(jumped).toHaveLength(1);
    expect(jumped[0]).not.toContain(String(LINE + 3));
    expect(jumped[0]).not.toMatch(/"count"/);
    // Without the "Counted" line: its date and time can hold the same number.
    expect(f.mail.sent[0]?.text.replace(/^ *Counted: .*$/m, "")).not.toMatch(new RegExp(`\\b${LINE}\\b`));
  });
});

describe("given the look at Sign-in mail can't run", () => {
  it("when the limits can't be read, then it is logged as a problem and nobody is mailed", async () => {
    const f = fermata({ FERMATA_SIGN_IN_LIMITS: "{}" });
    await links(LINE);
    const { lines } = await captured(() => cron(f));
    expect(f.mail.sent).toEqual([]);
    expect(lines.some((l) => l.includes("sign_in_unconfigured") && l.includes("FERMATA_SIGN_IN_LIMITS"))).toBe(true);
  });

  it("when the store fails, then it is logged and the retention run still runs", async () => {
    const f = fermata();
    await db.prepare("DROP TABLE sign_in_volume_alert").run();
    await links(LINE);
    const { lines } = await captured(() => cron(f));
    expect(lines.some((l) => l.includes("sign_in_volume_failed"))).toBe(true);
    expect(lines.some((l) => l.includes("retention_ran"))).toBe(true);
  });
});
