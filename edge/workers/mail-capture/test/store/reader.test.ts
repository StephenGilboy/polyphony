// INFRA-0007 security 1, 2 and 5: the reader, in the Workers runtime with
// the real local Durable Object and real Counterpoint checks over the
// testkit's synthetic Access team and keys (tests only). Only CI's own
// service token reads, once; everyone else gets the same 403.
import { env } from "cloudflare:workers";
import { CERTS_REFETCH_MS } from "@polyphony/access-gate";
import { TEST_ACCESS_AUD, TEST_ACCESS_CLIENT_ID, TEST_ACCESS_TEAM, accessAssertion, accessTestKey, serviceTokenClaims } from "@polyphony/testkit/access";
import { beforeEach, describe, expect, it } from "vitest";
import { type CaptureEnv, createCapture } from "../../src/index.ts";
import { MAX_TAKE_BODY_BYTES, RETENTION_MS } from "../../src/domain/limits.ts";
import { TAKE_PATH } from "../../src/domain/reader.ts";
import { type CaptureStoreNamespace, captureStore } from "../../src/shell/store.ts";
import { HOST, SIGN_IN } from "../fixtures/mail.ts";

const key = await accessTestKey();
const otherKey = await accessTestKey("testkit-access-other");
const store = () => captureStore(env["CAPTURE_STORE"] as CaptureStoreNamespace);
const readerEnv: CaptureEnv = {
  ...(env as unknown as CaptureEnv),
  ACCESS_TEAM_DOMAIN: TEST_ACCESS_TEAM,
  ACCESS_AUD: TEST_ACCESS_AUD,
  ACCESS_CI_CLIENT_ID: TEST_ACCESS_CLIENT_ID,
};
const nowS = () => Math.floor(Date.now() / 1000);

function capture(fetchCerts = async () => key.jwksJson) {
  return createCapture({ fetchCerts });
}

async function ciAssertion(claims: Record<string, unknown> = {}, options: Parameters<typeof accessAssertion>[2] = {}) {
  return accessAssertion(key, serviceTokenClaims(nowS(), claims), options);
}

function take(assertion: string | null, body: unknown = { since: Date.now() - 60_000 }, init: RequestInit = {}) {
  const headers = new Headers({ "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) });
  if (assertion !== null) headers.set("cf-access-jwt-assertion", assertion);
  return new Request(`https://${HOST}${TAKE_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), ...init, headers });
}

async function expectForbidden(res: Response) {
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: "forbidden" });
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
}

beforeEach(async () => {
  await store().take(0, Date.now());
  await store().put([SIGN_IN], Date.now());
});

describe("given CI's own service token through Access", () => {
  it("when it takes since before the message arrived, then it gets the link once, no-store and nosniff", async () => {
    const worker = capture();
    const first = await worker.fetch(take(await ciAssertion()), readerEnv);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await first.json()) as { messages: { links: string[] }[] };
    expect(body.messages.flatMap((m) => m.links)).toEqual([SIGN_IN]);
    const second = await worker.fetch(take(await ciAssertion()), readerEnv);
    expect(await second.json()).toEqual({ messages: [] });
  });
  it("when nobody asked for mail, then the store answers and is empty", async () => {
    await store().take(0, Date.now());
    const res = await capture().fetch(take(await ciAssertion(), { since: Date.now() }), readerEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ messages: [] });
  });
});

describe("security: given a reader that isn't CI's own service token", () => {
  it.each([
    ["no assertion", async () => null],
    ["an empty assertion", async () => ""],
    ["a forged assertion signed by another key", async () => ciAssertion({}, { signWith: otherKey })],
    ["an expired assertion", async () => ciAssertion({ exp: nowS() - 60, iat: nowS() - 400, nbf: nowS() - 400 })],
    ["another application's audience", async () => ciAssertion({ aud: ["another-app-aud"] })],
    ["another team's issuer", async () => ciAssertion({ iss: "https://other-team.cloudflareaccess.example.test" })],
    ["the Owner signed in to Access", async () => ciAssertion({ common_name: undefined, email: "owner@example.test" })],
    ["the owner token", async () => ciAssertion({ common_name: "owner-synthetic.access" })],
    ["the agents' token", async () => ciAssertion({ common_name: "agent-synthetic.access" })],
    ["an alg=none header", async () => ciAssertion({}, { header: { alg: "none" } })],
  ])("when the request carries %s, then it gets the same 403 and the store keeps the message", async (_, assertion) => {
    await expectForbidden(await capture().fetch(take(await assertion()), readerEnv));
    expect((await store().take(0, Date.now())).flatMap((m) => m.links)).toEqual([SIGN_IN]);
  });

  it("when the team's certs can't be fetched, then it is refused (fail closed)", async () => {
    const worker = capture(async () => {
      throw new Error("certs unreachable");
    });
    await expectForbidden(await worker.fetch(take(await ciAssertion()), readerEnv));
  });

  it.each([
    ["no Access facts", { ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined, ACCESS_CI_CLIENT_ID: undefined }],
    ["no CI client id", { ACCESS_CI_CLIENT_ID: undefined }],
    ["an unfilled placeholder", { ACCESS_CI_CLIENT_ID: "{{access-ci-client-id}}" }],
  ])("when the Worker has %s, then even CI's token is refused", async (_, over) => {
    await expectForbidden(await capture().fetch(take(await ciAssertion()), { ...readerEnv, ...over }));
  });
});

describe("security: given a malformed take request", () => {
  it.each([
    ["GET", async () => new Request(`https://${HOST}${TAKE_PATH}`, { headers: { "cf-access-jwt-assertion": await ciAssertion() } }), 405, "method_not_allowed"],
    ["another path", async () => new Request(`https://${HOST}/_mail-capture/all`, { method: "POST", headers: { "content-type": "application/json", "cf-access-jwt-assertion": await ciAssertion() }, body: "{}" }), 404, "not_found"],
    ["a form body", async () => take(await ciAssertion(), "since=1", { headers: { "content-type": "application/x-www-form-urlencoded" } }), 415, "unsupported_media_type"],
    ["a body over the bound", async () => take(await ciAssertion(), JSON.stringify({ since: Date.now(), pad: "x".repeat(MAX_TAKE_BODY_BYTES) })), 413, "too_large"],
    ["an extra key", async () => take(await ciAssertion(), { since: Date.now(), all: true }), 400, "bad_request"],
    ["a since older than retention", async () => take(await ciAssertion(), { since: Date.now() - RETENTION_MS - 60_000 }), 400, "since_out_of_range"],
  ])("when it is %s, then it is refused with a fixed answer and the store keeps the message", async (_, request, status, error) => {
    const res = await capture().fetch(await request(), readerEnv);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await store().take(0, Date.now())).flatMap((m) => m.links)).toEqual([SIGN_IN]);
  });

  it("when a request without credentials asks with GET, then the answer reveals nothing about the store", async () => {
    const res = await capture().fetch(new Request(`https://${HOST}${TAKE_PATH}`), readerEnv);
    expect(res.status).toBe(405);
    expect(await res.text()).not.toContain(HOST);
  });
});

describe("security: given the team rotates its key (the certs refetch)", () => {
  // A fetchCerts that counts its calls and serves the old set until told to rotate.
  function rotatingCerts(before: string, after: string) {
    const calls: string[] = [];
    let rotatedNow = false;
    return {
      calls,
      rotate: () => {
        rotatedNow = true;
      },
      fetchCerts: async (team: string) => {
        calls.push(team);
        return rotatedNow ? after : before;
      },
    };
  }

  it("when two assertions from the new key arrive within the interval, then they are refused and the certs are fetched once", async () => {
    const rotated = await accessTestKey("testkit-access-rotated");
    const certs = rotatingCerts(key.jwksJson, rotated.jwksJson);
    const t0 = Date.now();
    const worker = createCapture({ fetchCerts: certs.fetchCerts, now: () => t0 });
    const assertion = async () => accessAssertion(rotated, serviceTokenClaims(nowS()));
    await expectForbidden(await worker.fetch(take(await assertion()), readerEnv));
    await expectForbidden(await worker.fetch(take(await assertion()), readerEnv));
    expect(certs.calls).toEqual([TEST_ACCESS_TEAM]);
  });

  it("when the interval has passed and the team serves the new set, then CI's assertion from the new key is read", async () => {
    const rotated = await accessTestKey("testkit-access-rotated");
    const certs = rotatingCerts(key.jwksJson, rotated.jwksJson);
    const t0 = Date.now();
    let clock = t0;
    const worker = createCapture({ fetchCerts: certs.fetchCerts, now: () => clock });
    const assertion = async () => accessAssertion(rotated, serviceTokenClaims(nowS()));
    await expectForbidden(await worker.fetch(take(await assertion()), readerEnv));
    certs.rotate();
    clock = t0 + CERTS_REFETCH_MS - 1;
    await expectForbidden(await worker.fetch(take(await assertion(), { since: t0 - 60_000 }), readerEnv));
    expect(certs.calls).toHaveLength(1);
    clock = t0 + CERTS_REFETCH_MS;
    const res = await worker.fetch(take(await assertion(), { since: t0 - 60_000 }), readerEnv);
    expect(res.status).toBe(200);
    expect(certs.calls).toHaveLength(2);
    expect(((await res.json()) as { messages: { links: string[] }[] }).messages.flatMap((m) => m.links)).toEqual([SIGN_IN]);
  });
});
