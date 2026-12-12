// FU-496 (FER-0003): production's strict Turnstile check names the issuer's
// hostname, never its host with a port. The seam is called directly with
// production's Fermata on an issuer with a port (the app refuses a foreign
// Host before the seam), and the siteverify stand-in records the check it
// was asked to make.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { startup } from "../../src/shell/startup.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, registered } from "./harness.ts";

freshStorePerTest();

// Shaped like production's keys, and not Cloudflare's test keys; built in parts so no scanner reads them as real.
const PRODUCTION_SITEKEY = ["0x4AAAAAAA", "Bfixture00000000"].join("");
const PRODUCTION_SECRET = ["0x4AAAAAAA", "Bfixture-secret-0000000000"].join("");

describe("given production's Fermata on an issuer with a port (FU-496)", () => {
  it("then the Turnstile check it asks for is strict, for the issuer's hostname without the port", async () => {
    const checks: unknown[] = [];
    const verify = async (v: { check: unknown }) => (checks.push(v.check), true);
    const seam = emailSignIn({ verify, now: () => Math.floor(Date.now() / 1000), random: () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") });
    const f = fermataFor({ signIn: seam, over: { TURNSTILE_SITEKEY: PRODUCTION_SITEKEY, TURNSTILE_SECRET: PRODUCTION_SECRET, MAIL_CAPTURE_ADDRESS: undefined } });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const url = f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" });
    const started = await startup(f.env);
    if (!started.ok) throw new Error("startup refused");
    const request = new Request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, "cf-connecting-ip": "192.0.2.44" },
      body: new URLSearchParams({ email: VISITOR_EMAIL, "cf-turnstile-response": "any-token" }).toString(),
    });
    const work: Promise<unknown>[] = [];
    const fermata = { ...started.fermata, environment: "production" as const, issuer: "https://issuer.example.test:8443" };
    const r = await seam.run(request, {}, "Fixture Client", (async () => ({ kind: "Granted", scopes: [] })) as never, { env: f.env, db, fermata, waitUntil: (p) => work.push(p) });
    await Promise.all(work);
    expect(r.kind).toBe("Response");
    expect(checks).toEqual([{ kind: "strict", hostname: "issuer.example.test" }]);
  });
});
