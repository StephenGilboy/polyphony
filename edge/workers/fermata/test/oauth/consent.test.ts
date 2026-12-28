// FER-0003 PR 1 (D-265): the sign-in seam previews what an address would be
// granted before anyone approves, and can deny. In the Workers runtime
// against real local D1 and KV, through the app with the testkit's seam.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import type { Preview, SignIn } from "../../src/shell/oauth/sign_in/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, fermataFor, registered, rows, signInAs } from "./harness.ts";

freshStorePerTest();

type Calls = { calls: { label: string; preview: Preview }[] };

/** A seam that previews `email` and then answers a fixed page, as the consent screen will: nothing approved yet. */
function previewOnly(email: string): SignIn & { seen: Preview[] } {
  const seen: Preview[] = [];
  return {
    seen,
    async run(_r, _ar, _label, preview) {
      seen.push(await preview(email));
      return { kind: "Response", response: new Response("consent", { status: 200 }) };
    },
  };
}

describe("given a usable Sign-in, when the consent screen asks what would be granted", () => {
  it("then the preview answers exactly the Scopes the Grant then holds", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId, "echo:read fugue:write");
    const [call] = (f.signIn as unknown as Calls).calls;
    expect(call?.preview).toEqual({ kind: "Granted", scopes: ["echo:read"] });
    expect(tokens.scope).toBe("echo:read");
  });

  it("then the preview writes nothing: no Subject, no Grant, no Audit entry", async () => {
    const seam = previewOnly(VISITOR_EMAIL);
    const f = fermataFor({ signIn: seam });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" });
    expect(await r.text()).toBe("consent");
    expect(seam.seen).toEqual([{ kind: "Granted", scopes: ["echo:read"] }]);
    expect(await rows("subjects")).toEqual([]);
    expect(await rows("audit_log")).toEqual([]);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });

  it("then an Owner asking for a Private scope previews as Held, or Refused with no authenticator, and a request granting nothing as Refused", async () => {
    const owner = previewOnly(identityOf("staging").ownerEmail);
    const { challenge } = await pkce();
    // A synthetic base32 TOTP secret, never anyone's; and none, where a Private Scope is refused.
    for (const OWNER_TOTP_SECRET of [["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join(""), undefined]) {
      const f = fermataFor({ signIn: owner, over: { OWNER_TOTP_SECRET } });
      await f.client.authorize({ clientId: await registered(f), redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    }
    expect(owner.seen).toEqual([
      { kind: "Held", scopes: ["fugue:write"], screen: "private", totp: expect.objectContaining({ kind: "Ready" }) },
      { kind: "Refused", error: "access_denied" },
    ]);
    const visitor = previewOnly(VISITOR_EMAIL);
    const g = fermataFor({ signIn: visitor });
    const other = await registered(g);
    await g.client.authorize({ clientId: other, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(visitor.seen).toEqual([{ kind: "Refused", error: "invalid_scope" }]);
  });
});

describe("given the consent screen, when the person denies", () => {
  it("then the client is told access was denied, with its state and the issuer, and no Subject, Grant or Audit entry exists", async () => {
    const f = fermataFor({ signIn: signInAs(VISITOR_EMAIL, "deny") });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" });
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get("location") ?? "");
    expect(`${loc.origin}${loc.pathname}`).toBe(TEST_REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("code")).toBeNull();
    expect(loc.searchParams.get("state")).toBe("fixture-state");
    expect(loc.searchParams.get("iss")).toBe(f.issuer);
    expect(await rows("subjects")).toEqual([]);
    expect(await rows("audit_log")).toEqual([]);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });
});

describe("security: given an address Fermata refuses, when the seam previews it", () => {
  it("then the preview is Refused and nothing is written", async () => {
    const seam = previewOnly("not an address");
    const f = fermataFor({ signIn: seam });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge });
    expect(seam.seen).toEqual([{ kind: "Refused", error: "address_refused" }]);
    expect(await rows("subjects")).toEqual([]);
  });
});
