// FER-0014 PR 3 (FU-732, D-46, B19): Fermata's own Access check on staging,
// in the Workers runtime with Counterpoint's real rules over the testkit's
// synthetic team. Access answers first on real staging, so no live check can
// see these refusals; they are pinned here. Security first.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { REDIRECTING_ACCESS_TEAM, TEST_ACCESS_CLIENT_ID, accessAssertion, accessTestKey, serviceTokenClaims } from "@polyphony/testkit/access";
import { describe, expect, it } from "vitest";
import worker from "../../src/index.ts";
import { startup } from "../../src/shell/startup.ts";
import { accessRunKey, arriving, captured, envWith } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { fermataFor, registered } from "./harness.ts";

freshStorePerTest();

const now = () => Math.floor(Date.now() / 1000);
const PATHS = ["/oauth/authorize?client_id=x", "/oauth/token", "/oauth/register", "/oauth/grants", "/.well-known/oauth-authorization-server/oauth", "/oauth/nowhere", "/"];

/** An env whose storage and limits throw if anything touches them, and say so. */
function untouchable() {
  const touched: string[] = [];
  const trap = (name: string) =>
    new Proxy(
      {},
      {
        get: (_, k) => {
          touched.push(`${name}.${String(k)}`);
          throw new Error(`${name} was touched`);
        },
      },
    );
  const names = ["DB", "OAUTH_KV", "OAUTH_NETWORK_LIMIT", "SIGN_IN_IP_LIMIT", "SIGN_IN_MAIL"];
  return { touched, over: Object.fromEntries(names.map((n) => [n, trap(n)])) };
}

const lines = (all: string[]) => all.map((l) => JSON.parse(l) as Record<string, unknown>);

describe("security: given staging and a request Access didn't admit", () => {
  const other = accessTestKey("testkit-access-other");
  const signed = async (claims: Record<string, unknown> = {}, options: Parameters<typeof accessAssertion>[2] = {}) => accessAssertion(await accessRunKey(), serviceTokenClaims(now(), claims), options);

  it.each([
    ["none", async () => "", "access:missing"],
    ["a forged one", async () => signed({}, { signWith: await other }), "access:BadSignature"],
    ["one from a key the team doesn't have", async () => accessAssertion(await other, serviceTokenClaims(now())), "access:UnknownKey"],
    ["an expired one", async () => signed({ exp: now() - 3600, iat: now() - 7200, nbf: now() - 7200 }), "access:Expired"],
    ["another application's", async () => signed({ aud: ["another-app"] }), "access:WrongAudience"],
    ["another team's", async () => signed({ iss: "https://another-team.example.test" }), "access:WrongIssuer"],
    ["an unsigned one", async () => signed({}, { header: { alg: "none" }, signature: new Uint8Array(256) }), "access:Algorithm"],
  ])("when its assertion is %s, then every path, real or not, gets the same 403 before anything is read, counted or written", async (_, assertion, reason) => {
    const { touched, over } = untouchable();
    const f = fermataFor({ over });
    const token = await assertion();
    const { result, lines: logged } = await captured(async () => {
      const answers: string[] = [];
      for (const path of PATHS)
        for (const method of ["GET", "POST"]) {
          const r = await f.send(new Request(`${f.origin}${path}`, { method, headers: { "cf-access-jwt-assertion": token } }));
          answers.push(`${r.status} ${JSON.stringify([...r.headers])} ${await r.text()}`);
        }
      return answers;
    });
    expect(new Set(result).size).toBe(1);
    expect(result[0]).toMatch(/^403 .*\{"error":"forbidden"\}$/);
    expect(touched).toEqual([]);
    expect(lines(logged).map((l) => [l["outcome"], l["reason"]])).toEqual(result.map(() => ["access_refused", reason]));
  });

  it("then no log line or answer holds the assertion, any part of it or the identity in it", async () => {
    const f = fermataFor();
    const token = await signed({ aud: ["another-app"], email: "someone@example.test" });
    const { result, lines: logged } = await captured(async () => {
      const r = await f.send(new Request(`${f.origin}/oauth/grants`, { headers: { "cf-access-jwt-assertion": token, "cf-access-client-id": "sentinel-client-id", "cf-access-client-secret": "sentinel-client-secret" } }));
      return `${JSON.stringify([...r.headers])} ${await r.text()}`;
    });
    expect(logged).toHaveLength(1);
    const said = `${result}\n${logged.join("\n")}`;
    for (const secret of [...token.split("."), TEST_ACCESS_CLIENT_ID, "someone@example.test", "another-app", "sentinel-"]) expect(said).not.toContain(secret);
  });

  it("when the request is plain http, then it is still refused for that first, as before", async () => {
    const f = fermataFor();
    expect((await f.send(new Request("http://staging.example.com/oauth/grants", { headers: { "cf-access-jwt-assertion": "x" } }))).status).toBe(400);
  });
});

describe("security: given staging and the team's certs can't be fetched", () => {
  it("when a request arrives with a good assertion, then it is refused, and the log says it is a problem", async () => {
    const f = fermataFor({ fetchCerts: () => Promise.reject(new Error("certs unreachable")) });
    const { result, lines: logged } = await captured(() => f.send(new Request(`${f.origin}/oauth/grants`)));
    expect(result.status).toBe(403);
    expect(await result.text()).toBe('{"error":"forbidden"}');
    expect(lines(logged)).toEqual([expect.objectContaining({ outcome: "access_unavailable", reason: "access:certs" })]);
  });

  it("when the certs' address redirects, then the real fetch refuses rather than follow it (FU-561)", async () => {
    const env = envWith({ ACCESS_TEAM_DOMAIN: REDIRECTING_ACCESS_TEAM });
    const { result, lines: logged } = await captured(async () => worker.fetch(await arriving(new Request("https://staging.example.com/oauth/grants")), env, createExecutionContext()));
    expect(result.status).toBe(403);
    // The 403 alone would also come from the issuer check, had the redirect been followed.
    expect(lines(logged)).toEqual([expect.objectContaining({ outcome: "access_unavailable", reason: "access:certs" })]);
  });
});

describe("given staging and a request Access admitted", () => {
  it("when it reaches the deployed Worker, then the real certs fetch admits it and Fermata answers as before", async () => {
    const ask = async (path: string) => worker.fetch(await arriving(new Request(`https://staging.example.com${path}`)), envWith(), createExecutionContext());
    expect((await ask("/.well-known/oauth-authorization-server/oauth")).status).toBe(200);
    expect((await ask("/oauth/nowhere")).status).toBe(404);
  });

  it("when more requests follow, then the certs are fetched once", async () => {
    let fetched = 0;
    const f = fermataFor({ fetchCerts: async () => ((fetched += 1), (await accessRunKey()).jwksJson) });
    for (let i = 0; i < 3; i++) expect((await f.send(new Request(`${f.origin}/.well-known/oauth-authorization-server/oauth`))).status).toBe(200);
    expect(fetched).toBe(1);
  });
});

describe("given staging, when the call doesn't come from outside", () => {
  it("then the TokenAuthority and the hourly cron work with no assertion", async () => {
    const f = fermataFor({ fetchCerts: () => Promise.reject(new Error("never asked")) });
    const g = fermataFor();
    const { tokens } = await g.client.signInAndRedeem(await registered(g));
    expect((await f.authority().validateToken(tokens.access_token)).ok).toBe(true);
    const ctx = createExecutionContext();
    const { lines: logged } = await captured(async () => {
      await f.app.scheduled({ scheduledTime: Date.now(), cron: "17 * * * *" }, f.env, ctx);
      await waitOnExecutionContext(ctx);
    });
    expect(lines(logged).filter((l) => String(l["outcome"]).startsWith("access_") || l["outcome"] === "startup_refused")).toEqual([]);
  });

  it.each(["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"])("security: but with %s missing, then Fermata refuses to start, and so refuses a live token too", async (setting) => {
    const good = fermataFor();
    const { tokens } = await good.client.signInAndRedeem(await registered(good));
    const f = fermataFor({ over: { [setting]: undefined } });
    const { lines: logged } = await captured(async () => {
      expect((await f.send(new Request(`${f.origin}/oauth/grants`))).status).toBe(503);
      expect(await startup(f.env)).toEqual({ ok: false, settings: [setting] });
      expect((await f.authority().validateToken(tokens.access_token)).ok).toBe(false);
    });
    expect(lines(logged)).toEqual([expect.objectContaining({ outcome: "startup_refused", reason: setting })]);
  });
});
