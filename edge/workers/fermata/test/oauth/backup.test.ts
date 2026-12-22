// The nightly copy of OAUTH_KV after real sign-ins (OPS-0005). An undeclared
// key fails Fermata's whole copy, and anyone can make the OAuth library write
// some of its keys, so every kind it writes here must be decided about.
import { type KvSource, readKv } from "@polyphony/backup";
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { backup } from "../../src/shell/backup.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { fermataFor, registered } from "./harness.ts";

freshStorePerTest();
afterEach(() => vi.unstubAllGlobals());

type F = ReturnType<typeof fermataFor>;
const DOCUMENT = "https://client.example.test/cimd/backup.json";
const ES256 = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };

function serveDocument(over: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    String(input instanceof Request ? input.url : input) === DOCUMENT
      ? Response.json({ client_id: DOCUMENT, client_name: "Fixture CIMD Client", redirect_uris: [TEST_REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...over })
      : new Response("no", { status: 404 }),
  );
}

async function kinds(f: F): Promise<string[]> {
  return [...new Set((await f.kv.list()).keys.map((k) => k.name.slice(0, k.name.indexOf(":") + 1)))].toSorted();
}

async function copiedKeys(f: F): Promise<string[]> {
  const store = backup.stores.find((s) => s.kind === "kv");
  if (store?.kind !== "kv") throw new Error("no KV");
  return (await readKv(store, f.kv as unknown as KvSource, Math.floor(Date.now() / 1000))).part.entries.map((e) => e.key);
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const encoded = (v: unknown) => b64url(new TextEncoder().encode(JSON.stringify(v)));

describe("given a client that names a Client ID Metadata Document, when Fermata's keys are copied", () => {
  it("then opening the authorization page alone doesn't stop the copy", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    serveDocument();
    // The wrong redirect URI: the document is fetched and kept, and nobody signs in.
    await f.client.authorize({ clientId: DOCUMENT, redirectUri: `${TEST_REDIRECT_URI}/other`, challenge: (await pkce()).challenge });
    expect(await kinds(f)).toEqual(["cimd:", "client:"]);
    expect(await copiedKeys(f)).toEqual([`client:${clientId}`]);
  });

  it("then a sign-in with a signed client assertion doesn't either, and no Grant or token is copied", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const keys = (await crypto.subtle.generateKey(ES256, true, ["sign", "verify"])) as CryptoKeyPair;
    const { kty, crv, x, y } = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
    serveDocument({ token_endpoint_auth_method: "private_key_jwt", jwks: { keys: [{ kty, crv, x, y }] } });

    const { verifier, challenge } = await pkce();
    const got = f.client.codeFrom(await f.client.authorize({ clientId: DOCUMENT, redirectUri: TEST_REDIRECT_URI, challenge }));
    if (got === null) throw new Error("no code");
    const signed = `${encoded({ alg: "ES256", typ: "JWT" })}.${encoded({ iss: DOCUMENT, sub: DOCUMENT, aud: f.issuer, exp: Math.floor(Date.now() / 1000) + 60, jti: "fixture-1" })}`;
    const signature = b64url(new Uint8Array(await crypto.subtle.sign(ES256, keys.privateKey, new TextEncoder().encode(signed))));
    const r = await f.client.exchange(DOCUMENT, got.code, verifier, { client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: `${signed}.${signature}` });
    expect(r.status, await r.clone().text()).toBe(200);

    expect(await kinds(f)).toEqual(["cimd:", "client-assertion-jti:", "client:", "grant:", "token:"]);
    expect(await copiedKeys(f)).toEqual([`client:${clientId}`]);
  });
});
