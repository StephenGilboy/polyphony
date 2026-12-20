// FER-0004: Fermata's live scenarios (development/live/fermata/scenarios.mjs)
// run here against the real Worker with the production sign-in seam, so the
// checks staging runs are known to pass against this code. The sign-in
// replay (FER-0003 PR 5) reads its mail from a stand-in for staging's
// capture store, which answers the take with the links Fermata mailed, and
// its siteverify accepts only Turnstile's dummy token, as staging's test
// secret does.
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs module outside this package, without types.
import { TURNSTILE_DUMMY_TOKEN, scenarios } from "../../../../../development/live/fermata/scenarios.mjs";
import { nowSeconds } from "../../src/shell/oauth/clock.ts";
import { emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { LIVE_COMPONENTS, oauthOf } from "../fixtures/config.ts";
import { fermataFor } from "./harness.ts";

freshStorePerTest();

/** Only for the fixture host: the capture address is capture@ on it. */
const f0 = { origin: oauthOf("staging").origin };

type Scenario = { id: string; targets?: (ctx: unknown) => string[] | Promise<string[]>; run(ctx: unknown): Promise<{ ok: boolean; detail: string }> };

const random32 = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** Staging's siteverify with its always-pass test secret: the dummy token passes, nothing else does. */
const signIn = () => emailSignIn({ verify: async (v) => v.token === TURNSTILE_DUMMY_TOKEN, now: nowSeconds, random: random32 });
type Init = { method?: string; headers?: Record<string, string>; body?: string; withAccess?: boolean };

/**
 * OPS-0003's runner context (development/live/README.md) over the Worker:
 * ctx.url(path) and ctx.http.request(url, { method, headers, body, withAccess })
 * answering { status, header(name), body }; https only, no redirect followed.
 * Access isn't in front of the pool, so a request without withAccess: true is
 * refused here as Access would refuse it.
 */
let networks = 0;
function runnerCtx(f: ReturnType<typeof fermataFor>, secrets: string[]) {
  const host = new URL(f.origin).host;
  // Cloudflare's edge adds the caller's address. Each run gets its own network, as each staging-live run would:
  // staging's per-network limit (1 a minute) outlives the per-test store, and a second sign-in from one network would send no mail.
  networks += 1;
  const network = `10.${networks}.0.1`;
  const url = (path: string) => `https://${host}${path}`;
  let taken = 0;
  async function request(u: string, { method = "GET", headers = {}, body, withAccess = false }: Init = {}) {
    if (new URL(u).protocol !== "https:" || new URL(u).host !== host) throw new Error("only the staging host over https");
    if (withAccess !== true) return { status: 302, header: (n: string) => (n.toLowerCase() === "location" ? "https://team.cloudflareaccess.com/cdn-cgi/access/login" : null), body: "" };
    if (new URL(u).pathname === "/_mail-capture/take") {
      // The capture store's take: each mail Fermata sent since the last take, as its links.
      const fresh = f.mail.sent.slice(taken);
      taken = f.mail.sent.length;
      const messages = fresh.map((m) => ({ links: m.text.match(/https:\/\/\S+/g) ?? [] }));
      return { status: 200, header: () => null, body: JSON.stringify({ messages }) };
    }
    const res = await f.send(new Request(u, { method, headers: { ...headers, "cf-connecting-ip": network }, redirect: "manual", ...(body === undefined ? {} : { body }) }));
    const text = await res.text();
    return { status: res.status, header: (n: string) => res.headers.get(n), body: text };
  }
  return { env: "staging", host, hosts: { staging: host, production: null }, url, http: { request }, components: { deployed: [...LIVE_COMPONENTS.staging, "mail-capture"] }, signInMail: true, addSecret: (v: string) => secrets.push(v) };
}

describe("given Fermata as staging deploys it (the production sign-in seam), when the live scenarios run against it", () => {
  for (const s of scenarios as Scenario[]) {
    it(`then ${s.id} passes, and its detail holds nothing it registered as secret`, async () => {
      const f = fermataFor({ signIn: signIn(), over: { MAIL_CAPTURE_ADDRESS: `capture@${new URL(f0.origin).host}` } });
      const secrets: string[] = [];
      const ctx = runnerCtx(f, secrets);
      expect(await (s.targets?.(ctx) ?? ["fermata"]), s.id).not.toEqual([]);
      const r = await s.run(ctx);
      expect(r, s.id).toMatchObject({ ok: true });
      for (const secret of secrets) expect(r.detail).not.toContain(secret);
    }, 30_000);
  }

  it("then the sign-in replay really signed in: one Sign-in mail went to the capture address, and it registered the link, cookie, code and token as secrets", async () => {
    const replay = (scenarios as Scenario[]).find((s) => s.id === "fermata.sign-in-replay");
    const capture = `capture@${new URL(f0.origin).host}`;
    const f = fermataFor({ signIn: signIn(), over: { MAIL_CAPTURE_ADDRESS: capture } });
    const secrets: string[] = [];
    expect(await replay?.run(runnerCtx(f, secrets))).toMatchObject({ ok: true });
    expect(f.mail.sent.map((m) => m.to)).toEqual([capture]);
    expect(secrets.some((v) => v.includes("/oauth/link/"))).toBe(true);
    expect(secrets.some((v) => v.startsWith("__Host-fermata-sign-in="))).toBe(true);
    expect(secrets.length).toBeGreaterThanOrEqual(5);
  }, 30_000);
});
