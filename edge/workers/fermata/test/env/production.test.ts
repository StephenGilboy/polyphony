// Run by the "production" project: Fermata as env.production configures it,
// with production's own synthetic pepper. Held from every deploy until its
// config handover (FU-440), not by a refusal here.
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { OWNER_COOKIE, ownerSessionHashInput } from "../../src/domain/grants_view/owner_session.ts";
import { OwnerPages } from "../../src/index.ts";
import { startup } from "../../src/shell/startup.ts";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { insertGrantsSession } from "../../src/shell/storage/index.ts";
import { TURNSTILE_GRANTS_ACTION } from "../../src/domain/sign_in/turnstile.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { identityOf, oauthOf } from "../fixtures/config.ts";
import { db, fermataFor, rows } from "../oauth/harness.ts";
import { envWith } from "../helpers.ts";

describe("security: given two environments", () => {
  it("when the same email is derived in each, then the SubjectIds differ because each has its own pepper (D-46)", async () => {
    const s = await startup(envWith());
    if (!s.ok) throw new Error(`startup refused: ${s.settings.join(",")}`);
    expect(s.fermata.environment).toBe("production");
    const email = identityOf("staging").ownerEmail;
    expect(identityOf("production").ownerEmail).toBe(email);
    const r = await s.fermata.subjectFor(email);
    expect(r.ok && r.value.subjectId).toBe(identityOf("production").ownerSubjectId);
    expect(r.ok && r.value.subjectId).not.toBe(identityOf("staging").ownerSubjectId);
  });

  it("refuses production started with staging's Owner SubjectId", async () => {
    expect(await startup(envWith({ OWNER_SUBJECT_ID: identityOf("staging").ownerSubjectId }))).toEqual({ ok: false, settings: ["OWNER_SUBJECT_ID"] });
  });
});

// FER-0005 PR 3a review, blocking 1: production checks Turnstile strictly, and the Grants form's answer must carry the grants action.
describe("security: given production's Grants email form", () => {
  it("when it is posted, then siteverify's answer is checked strictly for this host and the grants action, not the sign-in form's", async () => {
    const checks: unknown[] = [];
    const deps = { verify: async (v: { check: unknown }) => (checks.push(v.check), false), now: () => Math.floor(Date.now() / 1000), random: () => "unused" };
    const f = fermataFor({ env: "production", grants: grantsPage(deps), over: { SIGN_IN_IP_LIMIT: { limit: async () => ({ success: true }) } } });
    const r = await f.send(
      new Request(`${f.origin}/oauth/grants`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, "cf-connecting-ip": "192.0.2.44" },
        body: new URLSearchParams({ email: "visitor@example.test", "cf-turnstile-response": "a-token" }).toString(),
      }),
    );
    expect(r.status).toBe(400);
    expect(checks).toEqual([{ kind: "strict", hostname: new URL(oauthOf("production").issuer).hostname, action: TURNSTILE_GRANTS_ACTION }]);
  });
});

describe("given production, which has no Access in front (FER-0014)", () => {
  it("when a request arrives with no assertion, then Fermata answers it and fetches no certs", async () => {
    let fetched = 0;
    const f = fermataFor({ env: "production", fetchCerts: async () => ((fetched += 1), "") });
    const r = await f.send(new Request(`${f.origin}/.well-known/oauth-authorization-server/oauth`));
    expect(r.status).toBe(200);
    expect(fetched).toBe(0);
  });
});

// Production's own config holds the switch off (FER-0013, D-426). The PR that turns it on for the first page that needs it changes this test.
describe("given production, where the switch for the Owner's own pages is off (FER-0013)", () => {
  it("when the Owner passes the code step, then everything is as before: one cookie, no Owner session and nothing about one on the page", async () => {
    const secret = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
    const f = fermataFor({ env: "production", over: { OWNER_TOTP_SECRET: secret } });
    expect(f.env["OWNER_PAGES"]).toBe("off");
    const [p, bytes] = [await pagesFor(f.env), decodeOwnerTotpSecret(secret)];
    if (p === null || bytes === null) throw new Error("not configured");
    const id = `${"A".repeat(42)}A`;
    const now = Math.floor(Date.now() / 1000);
    expect((await insertGrantsSession(db, { sessionHash: await keyedHash(p.key, grantsSessionHashInput(id)), subjectId: identityOf("production").ownerSubjectId, createdAt: now })).ok).toBe(true);
    const headers = { cookie: `${GRANTS_COOKIE}=${id}`, origin: f.origin, "content-type": "application/x-www-form-urlencoded" };
    const before = await (await f.send(new Request(`${f.origin}/oauth/grants`, { headers }))).text();
    expect(before).toContain(`<h2 id="owner-step">Everyone's connections</h2>
<p>As the site owner you can see every connection, after a code from your authenticator app.</p>
<form method="post"`);
    const code = await codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000));
    const r = await f.send(new Request(`${f.origin}/oauth/grants/owner`, { method: "POST", redirect: "manual", headers, body: new URLSearchParams({ code }).toString() }));
    expect(r.status).toBe(303);
    const cookies = r.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(new RegExp(`^${GRANTS_COOKIE}=`));
    expect(await rows("owner_sessions")).toEqual([]);
    const after = await (await f.send(new Request(`${f.origin}/oauth/grants`, { headers: { cookie: cookies[0]?.split(";")[0] ?? "" } }))).text();
    expect(after).toContain("Everyone else's connections");
    for (const page of [before, after]) expect(page).not.toContain("your own pages");
  });

  it("when the confirm page is asked for, or posted to, then it is the same 404 as a path Fermata doesn't serve", async () => {
    const f = fermataFor({ env: "production" });
    const other = await f.send(new Request(`${f.origin}/oauth/no-such-page`));
    const body = await other.text();
    for (const init of [{}, { method: "POST", headers: { origin: f.origin }, body: "code=123456" }]) {
      const r = await f.send(new Request(`${f.origin}/oauth/confirm?c=${"r".repeat(43)}`, init));
      expect([r.status, await r.text(), [...r.headers]]).toEqual([404, body, [...other.headers]]);
    }
    expect(await rows("owner_code_failures")).toEqual([]);
  });

  it("when Cadence asks for the Owner's pages, then all three calls refuse, whatever the cookie, and nothing is stored", async () => {
    const f = fermataFor({ env: "production" });
    const p = await pagesFor(f.env);
    if (p === null) throw new Error("not configured");
    // A session row as an earlier release with the switch on would have left it.
    const id = `${"A".repeat(42)}A`;
    const now = Math.floor(Date.now() / 1000);
    await db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, 0, ?3)").bind(await keyedHash(p.key, ownerSessionHashInput(id)), identityOf("production").ownerSubjectId, now).run();
    const pages = new OwnerPages(createExecutionContext(), f.env);
    const cookie = `${OWNER_COOKIE}=${id}`;
    const answers = [await pages.session(cookie), await pages.openConfirmation(cookie, "lessons_review", "ab".repeat(32), { publish: 1 }), await pages.useConfirmation(cookie, "lessons_review", id)];
    expect(answers).toEqual([{ ok: false }, { ok: false }, { ok: false }]);
    expect(await rows("owner_confirmations")).toEqual([]);
  });
});
