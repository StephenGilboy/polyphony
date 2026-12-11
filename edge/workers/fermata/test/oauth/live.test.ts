// FER-0004: Fermata's live scenarios (development/live/fermata/scenarios.mjs)
// run here against the real Worker with the production sign-in seam, so the
// checks staging will run after FU-470 are known to pass against this code.
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs module outside this package, without types.
import { scenarios } from "../../../../../development/live/fermata/scenarios.mjs";
import { emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { fermataFor } from "./harness.ts";

freshStorePerTest();

type Scenario = { id: string; run(ctx: unknown): Promise<{ ok: boolean; detail: string }> };
type Init = { method?: string; headers?: Record<string, string>; body?: string; withAccess?: boolean };

/**
 * OPS-0003's runner context (development/live/README.md) over the Worker:
 * ctx.url(path) and ctx.http.request(url, { method, headers, body, withAccess })
 * answering { status, header(name), body }; https only, no redirect followed.
 * Access isn't in front of the pool, so a request without withAccess: true is
 * refused here as Access would refuse it.
 */
function runnerCtx(f: ReturnType<typeof fermataFor>) {
  const host = new URL(f.origin).host;
  const url = (path: string) => `https://${host}${path}`;
  async function request(u: string, { method = "GET", headers = {}, body, withAccess = false }: Init = {}) {
    if (new URL(u).protocol !== "https:" || new URL(u).host !== host) throw new Error("only the staging host over https");
    if (withAccess !== true) return { status: 302, header: (n: string) => (n.toLowerCase() === "location" ? "https://team.cloudflareaccess.com/cdn-cgi/access/login" : null), body: "" };
    const res = await f.send(new Request(u, { method, headers, redirect: "manual", ...(body === undefined ? {} : { body }) }));
    const text = await res.text();
    return { status: res.status, header: (n: string) => res.headers.get(n), body: text };
  }
  return { env: "staging", host, hosts: { staging: host, production: null }, url, http: { request } };
}

describe("given Fermata as staging deploys it (the production sign-in seam), when the live scenarios run against it", () => {
  for (const s of scenarios as Scenario[]) {
    it(`then ${s.id} passes`, async () => {
      const f = fermataFor({ signIn: emailSignIn() });
      const r = await s.run(runnerCtx(f));
      expect(r, s.id).toMatchObject({ ok: true });
    });
  }
});
