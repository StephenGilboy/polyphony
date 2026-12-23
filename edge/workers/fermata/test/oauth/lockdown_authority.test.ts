// FER-0009 PR 2a (D-360): the authority and the refresh rule under
// Lockdown. While Lockdown is on every token check answers `locked`, so
// Cadence refuses with 503 before any Motif; once it is cleared, a Grant
// made at or before its start still never works, nor does its refresh
// token. A new sign-in after the clear works. Lockdown is set here with the
// raw SQL the panic button (PR 5) and lockdown.sh (PR 6) will run.
import { describe, expect, it } from "vitest";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { auditFor, db, fermataFor, grantOf, pressAfterTheGate, registered } from "./harness.ts";

freshStorePerTest();

const press = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'web')").run();
const clear = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'web')").run();

async function signedIn() {
  const f = fermataFor();
  const clientId = await registered(f);
  const { tokens } = await f.client.signInAndRedeem(clientId);
  return { f, clientId, access: tokens.access_token, refresh: tokens.refresh_token ?? "" };
}

describe("security: Lockdown stops every Grant (D-360)", () => {
  it("given an attacker holding a valid Owner or Visitor token, when Lockdown turns on, then that token stops working on its very next call, and the answer says locked", async () => {
    const { f, access } = await signedIn();
    expect((await f.authority().validateToken(access)).ok).toBe(true);
    await press();
    expect(await f.authority().validateToken(access)).toEqual({ ok: false, locked: true });
  });

  it("given Lockdown is on, then a forged or malformed token is refused as before (401 at Cadence): it names no live Grant, so Lockdown isn't read for it", async () => {
    const { f, access } = await signedIn();
    await press();
    const [subject, grant] = access.split(":");
    const forged = `${subject}:${grant}:${"x".repeat(32)}`;
    expect(await f.authority().validateToken(forged)).toEqual({ ok: false });
    expect(await f.authority().validateToken(42)).toEqual({ ok: false });
  });

  it("given a Grant made before a Lockdown, when Lockdown is cleared, then it still never works and its refresh token gets nothing", async () => {
    const { f, clientId, access, refresh } = await signedIn();
    await press();
    await clear();
    expect(await f.authority().validateToken(access)).toEqual({ ok: false });
    expect((await f.client.refresh(clientId, refresh)).status).toBe(400);
  });

  it("given Lockdown is on, when a client refreshes, then the gate answers 503 locked and the Grant isn't ended for it", async () => {
    const { f, clientId, refresh, access } = await signedIn();
    await press();
    const r = await f.client.refresh(clientId, refresh);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "locked" });
    expect((await auditFor(grantOf(access))).map((e) => e["event"])).toEqual(["granted"]);
  });

  it("given a press that lands just after the gate, when a client refreshes, then it gets 503 temporarily_unavailable and the Grant isn't ended for it", async () => {
    const { f, clientId, refresh, access } = await signedIn();
    await press();
    f.env["DB"] = pressAfterTheGate();
    const r = await f.client.refresh(clientId, refresh);
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: string }).error).toBe("temporarily_unavailable");
    expect((await auditFor(grantOf(access))).map((e) => e["event"])).toEqual(["granted"]);
  });

  it("given Lockdown was cleared, when someone signs in again, then the new Grant works and refreshes", async () => {
    const first = await signedIn();
    await press();
    await clear();
    // The clear's own second still refuses (the cutoff is <=), so wait out D1's clock.
    await new Promise((r) => setTimeout(r, 1100));
    const { tokens } = await first.f.client.signInAndRedeem(first.clientId);
    expect((await first.f.authority().validateToken(tokens.access_token)).ok).toBe(true);
    expect((await first.f.client.refresh(first.clientId, tokens.refresh_token ?? "")).status).toBe(200);
  });

  for (const via of ["web", "cli"]) {
    it(`pins the same second: a Grant granted in the press's own second is cut off after the clear (a ${via} row)`, async () => {
      const { f, access } = await signedIn();
      const grantedAt = (await auditFor(grantOf(access))).find((e) => e["event"] === "granted")?.["at"] as number;
      // Within D1's minute a test row may name its time: the granted entry's own second.
      await db.prepare("INSERT INTO lockdown_events (at, state, via) VALUES (?1, 'on', ?2)").bind(grantedAt, via).run();
      await clear();
      expect(await f.authority().validateToken(access)).toEqual({ ok: false });
    });
  }

  it("security: a Grant with no granted entry is refused", async () => {
    const { f, access } = await signedIn();
    await db.prepare("DROP TRIGGER IF EXISTS audit_log_retention_only").run();
    await db.prepare("DROP TRIGGER IF EXISTS last_used_from_granted").run();
    await db.prepare("DELETE FROM last_used").run();
    await db.prepare("DELETE FROM audit_log WHERE event = 'granted'").run();
    expect(await f.authority().validateToken(access)).toEqual({ ok: false });
  });

  it("security: given Fermata can't read Lockdown, when a token is checked, then it answers unavailable, never a pass (fail closed)", async () => {
    const { f, access } = await signedIn();
    await db.prepare("DROP TABLE lockdown_events").run();
    expect(await f.authority().validateToken(access)).toEqual({ ok: false, unavailable: true });
  });
});
