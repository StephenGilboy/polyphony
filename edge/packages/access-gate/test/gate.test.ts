// FER-0014 PR 2: the shared Access gate, in the Workers runtime with
// Counterpoint's real checks over the testkit's synthetic team. Cadence and
// the mail capture also test it through their own Workers. Security first.
import { type AccessTestKey, TEST_ACCESS_AUD, TEST_ACCESS_CLIENT_ID, TEST_ACCESS_TEAM, accessAssertion, accessTestKey, serviceTokenClaims } from "@polyphony/testkit/access";
import { beforeAll, describe, expect, it } from "vitest";
import { CERTS_MAX_AGE_MS, CERTS_REFETCH_MS, type FetchCerts, accessGate } from "../src/index.ts";

const NOW = 1_765_000_000;
const NOW_MS = NOW * 1000;
const FACTS = { teamDomain: TEST_ACCESS_TEAM, aud: TEST_ACCESS_AUD };
let key: AccessTestKey;
let other: AccessTestKey;

beforeAll(async () => {
  key = await accessTestKey();
  other = await accessTestKey("testkit-access-other");
});

const asking = (assertion?: string) => new Request("https://polyphony.test/any", assertion === undefined ? {} : { headers: { "cf-access-jwt-assertion": assertion } });
const good = (signer = key) => accessAssertion(signer, serviceTokenClaims(NOW));

/** An assertion that is good now and still good well after CERTS_MAX_AGE_MS. */
const longLived = () => accessAssertion(key, serviceTokenClaims(NOW, { exp: NOW + (2 * CERTS_MAX_AGE_MS) / 1000 }));

/** A gate over certs that a test can change, and the teams it asked for. */
function gateOver(first: () => unknown) {
  const asked: string[] = [];
  let answer = first;
  const fetchCerts = (async (team: string) => {
    asked.push(team);
    return answer();
  }) as FetchCerts;
  return {
    asked,
    check: accessGate(fetchCerts),
    serve: (next: () => unknown) => {
      answer = next;
    },
  };
}
const down = () => {
  throw new Error("certs unreachable");
};

describe("security: given a request Access didn't admit to this application", () => {
  it.each([
    ["no assertion", async () => undefined, "access:missing"],
    ["an empty assertion", async () => "", "access:missing"],
    ["a forged assertion, signed by another key under the team key's id", () => accessAssertion(key, serviceTokenClaims(NOW), { signWith: other }), "access:BadSignature"],
    ["an expired assertion", () => accessAssertion(key, serviceTokenClaims(NOW - 3600)), "access:Expired"],
    ["another application's audience", () => accessAssertion(key, serviceTokenClaims(NOW, { aud: ["another-app"] })), "access:WrongAudience"],
    ["another team's issuer", () => accessAssertion(key, serviceTokenClaims(NOW, { iss: "https://another-team.example.test" })), "access:WrongIssuer"],
    ["an alg of none", () => accessAssertion(key, serviceTokenClaims(NOW), { header: { alg: "none" }, signature: new Uint8Array(256) }), "access:Algorithm"],
  ])("when it carries %s, then it is refused with a fixed reason and nothing else", async (_, assertion, reason) => {
    const { check } = gateOver(() => key.jwksJson);
    expect(await check(asking(await assertion()), FACTS, NOW_MS)).toEqual({ ok: false, reason });
  });

  it("when it carries no assertion, then the certs aren't fetched", async () => {
    const { asked, check } = gateOver(() => key.jwksJson);
    await check(asking(), FACTS, NOW_MS);
    expect(asked).toEqual([]);
  });
});

describe("security: given the team's certs can't be had", () => {
  const noCerts: [string, () => unknown][] = [
    ["the fetch fails", down],
    ["the answer isn't text", () => ({ keys: [] })],
    ["the answer is a page, not a key list", () => "<html>Sign in</html>"],
    ["the answer is JSON with no key list", () => "{}"],
    ["the answer is longer than a key list may be", () => JSON.stringify({ keys: [], pad: "x".repeat(1_000_000) })],
  ];

  it.each(noCerts)("when %s, then even a good assertion is refused, and the certs are asked for again only after the interval", async (_, answer) => {
    const g = gateOver(answer);
    const refused = { ok: false, reason: "access:certs" };
    expect(await g.check(asking(await good()), FACTS, NOW_MS)).toEqual(refused);
    g.serve(() => key.jwksJson);
    expect(await g.check(asking(await good()), FACTS, NOW_MS + CERTS_REFETCH_MS - 1)).toEqual(refused);
    expect(g.asked).toHaveLength(1);
    expect((await g.check(asking(await good()), FACTS, NOW_MS + CERTS_REFETCH_MS)).ok).toBe(true);
    expect(g.asked).toHaveLength(2);
  });

  it.each(noCerts)("when %s on a later fetch, then the certs already held still admit, and that fetch counts towards the interval", async (_, answer) => {
    const g = gateOver(() => key.jwksJson);
    await g.check(asking(await good()), FACTS, NOW_MS);
    g.serve(answer);
    const later = NOW_MS + CERTS_REFETCH_MS;
    expect(await g.check(asking(await good(other)), FACTS, later)).toEqual({ ok: false, reason: "access:certs" });
    expect((await g.check(asking(await good()), FACTS, later)).ok).toBe(true);
    expect(await g.check(asking(await good(other)), FACTS, later + CERTS_REFETCH_MS - 1)).toEqual({ ok: false, reason: "access:UnknownKey" });
    expect(g.asked).toHaveLength(2);
  });
});

describe("security: given certs held for CERTS_MAX_AGE_MS", () => {
  it("when Access no longer lists the key, then an assertion it signed is refused", async () => {
    const g = gateOver(() => key.jwksJson);
    await g.check(asking(await good()), FACTS, NOW_MS);
    g.serve(() => other.jwksJson);
    expect((await g.check(asking(await longLived()), FACTS, NOW_MS + CERTS_MAX_AGE_MS - 1)).ok).toBe(true);
    expect(g.asked).toHaveLength(1);
    expect(await g.check(asking(await longLived()), FACTS, NOW_MS + CERTS_MAX_AGE_MS)).toEqual({ ok: false, reason: "access:UnknownKey" });
    expect(g.asked).toHaveLength(2);
  });

  it("when they can't be fetched again, then they aren't used any longer", async () => {
    const g = gateOver(() => key.jwksJson);
    await g.check(asking(await good()), FACTS, NOW_MS);
    g.serve(down);
    const old = NOW_MS + CERTS_MAX_AGE_MS;
    expect(await g.check(asking(await longLived()), FACTS, old)).toEqual({ ok: false, reason: "access:certs" });
    expect(await g.check(asking(await longLived()), FACTS, old + CERTS_REFETCH_MS - 1)).toEqual({ ok: false, reason: "access:certs" });
    expect(g.asked).toHaveLength(2);
    g.serve(() => key.jwksJson);
    expect((await g.check(asking(await longLived()), FACTS, old + CERTS_REFETCH_MS)).ok).toBe(true);
  });
});

describe("given requests that arrive while the certs are being fetched", () => {
  /** A gate whose fetches wait until the test answers them, in any order. */
  function held() {
    const waiting: ((text: string) => void)[] = [];
    const check = accessGate(() => new Promise<string>((resolve) => waiting.push(resolve)));
    return { check, waiting };
  }

  it("when they are the first ones, then each fetches for itself and all are admitted", async () => {
    const { check, waiting } = held();
    const assertion = await good();
    const all = [0, 1].map(() => check(asking(assertion), FACTS, NOW_MS));
    expect(waiting).toHaveLength(2);
    for (const answer of waiting) answer(key.jwksJson);
    expect((await Promise.all(all)).map((r) => r.ok)).toEqual([true, true]);
  });

  it("when an earlier request's fetch ends last, then its older certs don't replace the newer ones", async () => {
    const { check, waiting } = held();
    const [byOld, byNew] = [await good(), await good(other)];
    const first = check(asking(byOld), FACTS, NOW_MS);
    const second = check(asking(byNew), FACTS, NOW_MS + 1);
    waiting[1]?.(other.jwksJson);
    expect((await second).ok).toBe(true);
    waiting[0]?.(key.jwksJson);
    await first;
    expect(await check(asking(byOld), FACTS, NOW_MS + 2)).toEqual({ ok: false, reason: "access:UnknownKey" });
    expect((await check(asking(byNew), FACTS, NOW_MS + 2)).ok).toBe(true);
  });

  it("when an earlier request's fetch ends last, then the interval still counts from the later request", async () => {
    const { check, waiting } = held();
    const [known, unknown] = [await good(), await good(other)];
    const first = check(asking(known), FACTS, NOW_MS);
    const second = check(asking(known), FACTS, NOW_MS + CERTS_REFETCH_MS / 2);
    waiting[1]?.(key.jwksJson);
    await second;
    waiting[0]?.(key.jwksJson);
    await first;
    expect(await check(asking(unknown), FACTS, NOW_MS + CERTS_REFETCH_MS)).toEqual({ ok: false, reason: "access:UnknownKey" });
    expect(waiting).toHaveLength(2);
  });
});

describe("given an assertion Access signed for this application", () => {
  it("then the gate passes it and says who Access admitted", async () => {
    const { asked, check } = gateOver(() => key.jwksJson);
    expect(await check(asking(await good()), FACTS, NOW_MS)).toEqual({ ok: true, identity: { kind: "ServiceToken", client_id: TEST_ACCESS_CLIENT_ID } });
    expect(asked).toEqual([TEST_ACCESS_TEAM]);
  });

  it("when more follow, then the certs already held are used", async () => {
    const { asked, check } = gateOver(() => key.jwksJson);
    for (let i = 0; i < 3; i++) expect((await check(asking(await good()), FACTS, NOW_MS + i * CERTS_REFETCH_MS)).ok).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("when the team in the settings is another one, then its own certs are fetched, never the first team's used", async () => {
    const team = "https://another-team.example.test";
    const g = gateOver(() => key.jwksJson);
    await g.check(asking(await good()), FACTS, NOW_MS);
    g.serve(() => other.jwksJson);
    const signedByFirst = await accessAssertion(key, serviceTokenClaims(NOW, { iss: team }));
    expect(await g.check(asking(signedByFirst), { ...FACTS, teamDomain: team }, NOW_MS)).toEqual({ ok: false, reason: "access:UnknownKey" });
    expect(g.asked).toEqual([TEST_ACCESS_TEAM, team]);
  });
});

describe("given the team changes its key", () => {
  it("when assertions name the new key, then the certs are fetched again at most once per interval", async () => {
    const g = gateOver(() => key.jwksJson);
    expect((await g.check(asking(await good()), FACTS, NOW_MS)).ok).toBe(true);
    g.serve(() => other.jwksJson);
    expect(await g.check(asking(await good(other)), FACTS, NOW_MS + CERTS_REFETCH_MS - 1)).toEqual({ ok: false, reason: "access:UnknownKey" });
    expect(g.asked).toHaveLength(1);
    expect((await g.check(asking(await good(other)), FACTS, NOW_MS + CERTS_REFETCH_MS)).ok).toBe(true);
    expect(g.asked).toHaveLength(2);
  });

  it("when that second fetch fails, then it is refused as certs that can't be had", async () => {
    const g = gateOver(() => key.jwksJson);
    await g.check(asking(await good()), FACTS, NOW_MS);
    g.serve(down);
    expect(await g.check(asking(await good(other)), FACTS, NOW_MS + CERTS_REFETCH_MS)).toEqual({ ok: false, reason: "access:certs" });
  });
});
