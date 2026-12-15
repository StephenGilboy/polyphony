// FU-725 (D-357): a refresh token used again after its rotation retired it
// ends its Grant (RFC 9700 4.14.2, OWASP ASVS 5 10.4.5). The library keeps
// the previous token good for one lost response; a token older than that,
// once it was genuinely issued for the Grant, is reuse: whichever of the
// client and a thief presents it, the Grant is revoked for both. A forged
// token, or one presented by another client, proves nothing and ends nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { auditFor, db, downPastTheGate, fermataFor, grantOf, registered } from "./harness.ts";

freshStorePerTest();
afterEach(() => vi.useRealTimers());

type F = ReturnType<typeof fermataFor>;
type Pair = { access_token: string; refresh_token: string };

async function rotate(f: F, clientId: string, refreshToken: string): Promise<Pair> {
  const r = await f.client.refresh(clientId, refreshToken);
  expect(r.status).toBe(200);
  return (await r.json()) as Pair;
}

async function revokedForBoth(f: F, clientId: string, grantId: string, live: Pair): Promise<void> {
  expect(await f.authority().validateToken(live.access_token)).toEqual({ ok: false });
  expect((await f.client.refresh(clientId, live.refresh_token)).status).toBe(400);
  expect((await auditFor(grantId)).map((e) => e["event"]).filter((e) => e !== "refreshed")).toEqual(["granted", "revoked"]);
}

describe("security: refresh token reuse ends the Grant (FU-725, D-357)", () => {
  it("given a refresh token two rotations old, when the Grant's client presents it again, then it fails and the Grant is revoked: the live tokens stop working", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const second = await rotate(f, clientId, t1);
    const third = await rotate(f, clientId, second.refresh_token);
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    await revokedForBoth(f, clientId, grantOf(t1), third);
  });

  it("given a thief who refreshes with a stolen token the client has already rotated, when the client next refreshes, then it fails and the Grant is revoked: the thief's tokens stop working", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const stolen = tokens.refresh_token ?? "";
    const client = await rotate(f, clientId, stolen);
    // The library's one-step grace lets the thief through once; the client's token is now retired.
    const thief = await rotate(f, clientId, stolen);
    expect((await f.client.refresh(clientId, client.refresh_token)).status).toBe(400);
    await revokedForBoth(f, clientId, grantOf(stolen), thief);
  });

  it("given a stolen token the client has already rotated, when the thief presents it a second time, then it fails and the Grant is revoked at once, without waiting for the client (FU-734)", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const stolen = tokens.refresh_token ?? "";
    const client = await rotate(f, clientId, stolen);
    const thief = await rotate(f, clientId, stolen);
    expect((await f.client.refresh(clientId, stolen)).status).toBe(400);
    expect(await f.authority().validateToken(client.access_token)).toEqual({ ok: false });
    await revokedForBoth(f, clientId, grantOf(stolen), thief);
  });

  it("given a lost response retried once, when the same token comes a third time, then it fails and the Grant is revoked: the grace is one step (FU-734)", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    await rotate(f, clientId, t1);
    const retried = await rotate(f, clientId, t1);
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    await revokedForBoth(f, clientId, grantOf(t1), retried);
  });

  it("given a spent grace token presented by another client, then it fails and nothing is revoked (FU-734, D-255)", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    await rotate(f, clientId, t1);
    const retried = await rotate(f, clientId, t1);
    expect((await f.client.refresh(other, t1)).status).toBe(400);
    expect((await f.authority().validateToken(retried.access_token)).ok).toBe(true);
    expect((await auditFor(grantOf(t1))).map((e) => e["event"]).filter((e) => e !== "refreshed")).toEqual(["granted"]);
  });

  it("given storage failing while the previous token is checked, then the refresh is refused for now and nothing is revoked or issued (FU-734)", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const second = await rotate(f, clientId, t1);
    const real = f.env["DB"];
    f.env["DB"] = downPastTheGate();
    expect((await f.client.refresh(clientId, t1)).status).toBe(503);
    f.env["DB"] = real;
    expect((await f.authority().validateToken(second.access_token)).ok).toBe(true);
    expect((await rotate(f, clientId, second.refresh_token)).access_token).not.toBe("");
  });

  it("given a thief who refreshes first with a stolen current token, when the thief's retired token or the client's next one is used, then the Grant is revoked", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const stolen = tokens.refresh_token ?? "";
    const thief = await rotate(f, clientId, stolen);
    const client = await rotate(f, clientId, stolen);
    expect((await f.client.refresh(clientId, thief.refresh_token)).status).toBe(400);
    await revokedForBoth(f, clientId, grantOf(stolen), client);
  });

  it("given a lost response, when the client presents the same refresh token again, then it gets new tokens and the Grant lives on (the library's one-step grace)", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    await rotate(f, clientId, t1);
    const retried = await rotate(f, clientId, t1);
    const next = await rotate(f, clientId, retried.refresh_token);
    expect((await f.authority().validateToken(next.access_token)).ok).toBe(true);
    expect((await auditFor(grantOf(t1))).map((e) => e["event"]).filter((e) => e !== "refreshed")).toEqual(["granted"]);
  });

  it("given a forged refresh token naming a live Grant, or a retired one presented by another client, then it fails and nothing is revoked", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const [sid, gid] = t1.split(":");
    const second = await rotate(f, clientId, t1);
    const third = await rotate(f, clientId, second.refresh_token);
    expect((await f.client.refresh(clientId, `${sid}:${gid}:${"F".repeat(43)}`)).status).toBe(400);
    expect((await f.client.refresh(other, t1)).status).toBe(400);
    expect((await f.authority().validateToken(third.access_token)).ok).toBe(true);
    expect((await auditFor(gid ?? "")).map((e) => e["event"]).filter((e) => e !== "refreshed")).toEqual(["granted"]);
  });

  it("given storage failing while a reused token is checked, then the refresh still fails (the library refuses it) and nothing is revoked", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const second = await rotate(f, clientId, t1);
    const third = await rotate(f, clientId, second.refresh_token);
    const real = f.env["DB"];
    f.env["DB"] = downPastTheGate();
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    f.env["DB"] = real;
    expect((await f.authority().validateToken(third.access_token)).ok).toBe(true);
  });

  it("given the end entry can't be written, then nothing is revoked (the end entry comes first, D-255), and the next presentation of the retired token ends the Grant", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const second = await rotate(f, clientId, t1);
    const third = await rotate(f, clientId, second.refresh_token);
    const real = f.env["DB"] as { prepare(q: string): unknown; batch(s: unknown[]): Promise<unknown[]> };
    f.env["DB"] = {
      prepare: (q: string) => {
        if (q.startsWith("INSERT INTO audit_log")) throw new Error("d1 refuses the end entry");
        return real.prepare(q);
      },
      batch: (s: unknown[]) => real.batch(s),
    };
    const { lines } = await captured(() => f.client.refresh(clientId, t1));
    expect(lines.some((l) => l.includes("end_entry_failed"))).toBe(true);
    f.env["DB"] = real;
    expect((await f.authority().validateToken(third.access_token)).ok).toBe(true);
    expect((await auditFor(grantOf(t1))).map((e) => e["event"]).filter((e) => e !== "refreshed")).toEqual(["granted"]);
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    await revokedForBoth(f, clientId, grantOf(t1), third);
  });

  it("given a reuse, then the log names the reason and never a token", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const second = await rotate(f, clientId, t1);
    await rotate(f, clientId, second.refresh_token);
    const { lines } = await captured(() => f.client.refresh(clientId, t1));
    expect(lines.some((l) => l.includes("refresh_reused"))).toBe(true);
    for (const l of lines) for (const secret of [t1, second.refresh_token]) expect(l.includes(secret.split(":")[2] ?? "")).toBe(false);
  });

  it("stores only token hashes for retired refresh tokens, never a token", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const t1 = tokens.refresh_token ?? "";
    const second = await rotate(f, clientId, t1);
    await rotate(f, clientId, second.refresh_token);
    const stored = (await db.prepare("SELECT token_hash, grant_id FROM retired_refresh_tokens").all<{ token_hash: string; grant_id: string }>()).results;
    expect(stored.length).toBe(1);
    for (const r of stored) {
      expect(r.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.grant_id).toBe(grantOf(t1));
    }
  });
});
