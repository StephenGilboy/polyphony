// FER-0009 PR 2b (D-360): work begun before a Lockdown never makes a Grant,
// during it or after the clear. A Grant's props carry the mark read when
// Lockdown was found off; the code exchange writes the granted entry only
// while Lockdown is off and that mark is still the latest. A hold keeps
// the mark its authorize read. Lockdown is set with the raw SQL the panic
// button (PR 5) and lockdown.sh (PR 6) will run.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { readGrantProps } from "../../src/domain/oauth/index.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import type { D1Database, D1PreparedStatement } from "../../src/shell/storage/d1.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, pressAfterTheGate, registered, rows, waitingForm } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

const press = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'web')").run();
const clear = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'web')").run();
const granted = async () => (await rows("audit_log")).filter((e) => e["event"] === "granted");

type F = ReturnType<typeof fermataFor>;

async function codeIssued(f: F, clientId: string): Promise<{ code: string; verifier: string }> {
  const { verifier, challenge } = await pkce();
  const got = f.client.codeFrom(await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
  if (got === null) throw new Error("no code");
  return { code: got.code, verifier };
}

/** D1 that turns Lockdown on just before the code exchange's record runs: the press lands between the token request's checks and its write. */
function pressingBeforeTheRecord(): D1Database {
  const sqlOf = new WeakMap<object, string>();
  let armed = true;
  return {
    prepare(q: string): D1PreparedStatement {
      const s = db.prepare(q);
      sqlOf.set(s, q);
      const bind = s.bind.bind(s);
      // bind answers a new statement: keep its SQL too.
      return Object.assign(s, { bind: (...v: unknown[]) => { const b = bind(...v); sqlOf.set(b, q); return b; } });
    },
    async batch(statements: D1PreparedStatement[]) {
      if (armed && statements.some((s) => sqlOf.get(s)?.includes("INSERT INTO audit_log") === true)) {
        armed = false;
        await press();
      }
      return db.batch(statements);
    },
  };
}

describe("security: work begun before a Lockdown never makes a Grant (D-360)", () => {
  it("given a token request that passed the checks just before Lockdown was turned on, when it completes, then no token is issued and no Grant is recorded", async () => {
    const f = fermataFor({ over: { DB: pressingBeforeTheRecord() } });
    const clientId = await registered(f);
    const { code, verifier } = await codeIssued(f, clientId);
    const r = await f.client.exchange(clientId, code, verifier);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_grant");
    expect(await granted()).toEqual([]);
    expect(await rows("last_used")).toEqual([]);
  });

  it("given an authorization code issued before a Lockdown, when it is exchanged during it, or after the clear, then it is refused", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const during = await codeIssued(f, clientId);
    const after = await codeIssued(f, clientId);
    await press();
    // The gate answers first; a press landing just after it leaves the exchange's own refusal.
    expect((await f.client.exchange(clientId, during.code, during.verifier)).status).toBe(503);
    const raced = fermataFor({ over: { DB: pressAfterTheGate() } });
    expect((await raced.client.exchange(clientId, during.code, during.verifier)).status).toBe(400);
    await clear();
    expect((await f.client.exchange(clientId, after.code, after.verifier)).status).toBe(400);
    expect(await granted()).toEqual([]);
  });

  it("given Lockdown is on, when anyone completes an authorization, then nothing is held or issued and the answer is 503", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    await press();
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge });
    expect(r.status).toBe(503);
    expect(f.client.codeFrom(r)).toBeNull();
  });

  it("given a code issued after the clear, when it is exchanged, then the Grant is made", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    await press();
    await clear();
    const { code, verifier } = await codeIssued(f, clientId);
    expect((await f.client.exchange(clientId, code, verifier)).status).toBe(200);
    expect(await granted()).toHaveLength(1);
  });

  it("given props written before marks existed, then they read as mark 0; a mark that isn't a whole, non-negative number is no props at all", () => {
    const base = { subjectId: "A".repeat(43), kind: "Visitor", scopes: "echo:read", client: { id: "c", label: "Client" } };
    expect(readGrantProps(base)?.lockdownMark).toBe(0);
    expect(readGrantProps({ ...base, lockdownMark: 4 })?.lockdownMark).toBe(4);
    for (const bad of [-1, 1.5, "4", null]) expect(readGrantProps({ ...base, lockdownMark: bad })).toBeNull();
  });
});

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");

describe("security: a Pending owner hold made before a Lockdown can't be released after the clear (D-360)", () => {
  async function heldOwner() {
    const f = fermataFor({ email: identityOf("staging").ownerEmail, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    const clientId = await registered(f);
    const { verifier, challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
    const cookie = c?.split(";")[0]?.slice(OWNER_GRANT_COOKIE.length + 1) ?? "";
    expect(r.status).toBe(200);
    return { f, clientId, cookie, verifier };
  }

  async function release(f: F, cookie: string): Promise<Response> {
    const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
    if (bytes === null) throw new Error("fixture secret");
    const code = await codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000));
    return f.send(
      new Request(`${f.origin}/oauth/owner-grant`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", cookie: `${OWNER_GRANT_COOKIE}=${cookie}`, origin: f.origin },
        body: await waitingForm(f, cookie, code),
      }),
    );
  }

  it("keeps the mark its authorize read", async () => {
    await heldOwner();
    expect(await rows("pending_owner_grant_marks")).toEqual([{ cookie_hash: expect.stringMatching(/^[0-9a-f]{64}$/), lockdown_mark: 0 }]);
  });

  it("given a hold made before a Lockdown, when it is released after the clear, then no Grant is made", async () => {
    const { f, clientId, cookie, verifier } = await heldOwner();
    await press();
    await clear();
    const got = f.client.codeFrom(await release(f, cookie));
    if (got !== null) expect((await f.client.exchange(clientId, got.code, verifier)).status).toBe(400);
    expect(await granted()).toEqual([]);
  });

  it("given Lockdown is on, when a held request is released with a valid code, then it answers 503, the hold stays live, the code isn't spent and nothing is released", async () => {
    const { f, cookie } = await heldOwner();
    await press();
    const r = await release(f, cookie);
    expect(r.status).toBe(503);
    expect(r.headers.get("location")).toBeNull();
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await rows("owner_code_failures")).toEqual([]);
    expect((await rows("pending_owner_grants")).map((h) => h["ended_at"])).toEqual([null]);
    expect((await rows("audit_log")).map((e) => e["event"])).toEqual(["owner_grant_requested"]);
  });

  it("given a hold made after the clear, when it is released, then the Grant is made", async () => {
    await press();
    await clear();
    const { f, clientId, cookie, verifier } = await heldOwner();
    const got = f.client.codeFrom(await release(f, cookie));
    expect((await f.client.exchange(clientId, got?.code ?? "", verifier)).status).toBe(200);
    expect(await granted()).toHaveLength(1);
  });
});
