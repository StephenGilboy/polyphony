// TON-0003 security (D-35), B10: the publish command's refusals, the shared
// Cloudflare account (D-47, D-232), and that the publish credential and
// signing key never show. Against real local KV through the fake KV API.
import { beforeEach, describe, expect, it } from "vitest";
import { base64url, pointerSigningInput, pointerText, versionMeta, versionSigningInput } from "../../src/domain/signed.ts";
import { profileVersionFromDigest } from "../../src/domain/profile.ts";
import { parseProfileDocument } from "../../src/domain/parse.ts";
import { type Io, run } from "../../scripts/lib/command.ts";
import {
  ACCOUNT,
  EXIT,
  KV,
  type PublishKey,
  type World,
  currentPointer,
  docBytes,
  document,
  keySet,
  makeKey,
  makeWorld,
  publish,
  publishDoc,
  secondDocument,
  served,
  signWith,
  snapshot,
  versionKeys,
} from "./fixtures.ts";

let w: World;
beforeEach(async () => {
  w = await makeWorld();
});

const versionOf = (out: string): string => /(?:published|no change:) ([A-Za-z0-9_-]{43})/.exec(out)?.[1] ?? "";

/** Writes `doc` into `env`'s namespace signed with `key` for `signedFor`, as someone holding only a KV token and that key could. */
async function plant(env: "staging" | "production", doc: unknown, key: PublishKey, signedFor: "staging" | "production" = env): Promise<string> {
  const parsed = parseProfileDocument(JSON.stringify(doc));
  if (!parsed.ok) throw new Error("fixture");
  const v = profileVersionFromDigest(new Uint8Array(await crypto.subtle.digest("SHA-256", parsed.canonical))) as string;
  const vs = await signWith(key, versionSigningInput(signedFor, parsed.canonical));
  await KV[env].put(`profile/version/${v}`, parsed.canonical, { metadata: versionMeta(key.kid, vs) });
  const ps = await signWith(key, pointerSigningInput(signedFor, v as never));
  await KV[env].put("profile/current", pointerText({ environment: signedFor, version: v as never, kid: key.kid, signature: ps }));
  return v;
}

describe("security: refusals before any write", () => {
  it("given a document marked synthetic, when it is published to staging or production, then it is refused", async () => {
    for (const env of ["staging", "production"] as const) {
      const r = await publishDoc(w, env, document((d) => (d.synthetic = true)));
      expect(r.code).toBe(EXIT.refused);
      expect(r.err).toMatch(/synthetic/);
    }
    expect(w.api.calls).toEqual([]);
  });

  it("given a run without --env, when it starts, then it refuses and writes nothing", async () => {
    w.files.set("profile.json", docBytes(document()));
    const out: string[] = [];
    let read = false;
    const io: Io = {
      fetch: w.api.fetch,
      env: { TONIC_PUBLISH_PRIVATE_KEY: w.keys.staging.seed, TONIC_PUBLISH_KID: w.keys.staging.kid, CLOUDFLARE_KV_TOKEN: w.tokens.staging, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
      readFile: async () => {
        read = true;
        return new Uint8Array();
      },
      out: (l) => out.push(l),
      err: (l) => out.push(l),
      now: () => w.now,
      interactive: false,
    };
    for (const argv of [["profile.json"], ["--env", "local", "profile.json"], ["--env", "", "profile.json"], ["--env"]]) {
      expect(await run(argv, io)).toBe(EXIT.usage);
    }
    expect(read).toBe(false);
    expect(w.api.calls).toEqual([]);
    expect(out.join("\n")).toMatch(/--env staging\|production is required/);
  });

  it("given a document whose content includes a token-like or key-like string, when it is published, then it is refused by a secret-pattern check before anything is written", async () => {
    const r = await publishDoc(w, "staging", document((d) => ((d.person as Record<string, unknown>).region = ["gh", "p_", "x1Y2z3".repeat(6)].join(""))));
    expect(r.code).toBe(EXIT.refused);
    expect(r.err).toMatch(/refused: person\.region looks like a secret \(github-token\)/);
    expect(w.api.calls).toEqual([]);
  });

  it("given a document containing the run's own key or token, then it is refused", async () => {
    for (const secret of [w.keys.staging.seed, w.tokens.staging]) {
      const r = await publishDoc(w, "staging", document((d) => (((d.person as Record<string, unknown>).links as Record<string, unknown>[])[0] = { label: "Robin's code", url: `https://forge.example.org/${secret}` })));
      expect(r.code).toBe(EXIT.refused);
      expect(r.err).toMatch(/run-credential/);
      expect(r.text).not.toContain(secret);
    }
    expect(w.api.calls).toEqual([]);
  });

  it("given an invalid document in CI, then the error names path and rule and never the offending text; on a local terminal outside CI the sample is shown", async () => {
    const bad = document((d) => ((d.person as Record<string, unknown>).region = "Exampleland ‮ reversed"));
    const ci = await publishDoc(w, "staging", bad);
    expect(ci.code).toBe(EXIT.refused);
    expect(ci.err).toMatch(/the document is invalid at person\.region: [a-z_]+/);
    expect(ci.text).not.toMatch(/Exampleland|reversed|202e/);
    const local = await publishDoc(w, "staging", bad, [], { env: { CI: undefined }, interactive: true });
    expect(local.err).toMatch(/Exampleland/);
    const piped = await publishDoc(w, "staging", bad, [], { env: { CI: undefined }, interactive: false });
    expect(piped.text).not.toMatch(/Exampleland/);
  });
});

describe("security: a rollback to a version today's parser refuses", () => {
  it("given a rollback to a version that would fail today's parser, when it is attempted, then it is refused", async () => {
    await publishDoc(w, "staging", document());
    // A version signed with the run's own key in the past, whose bytes today's parser refuses.
    const bytes = new TextEncoder().encode(JSON.stringify({ ...document(), schema: 0 }));
    const v = profileVersionFromDigest(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))) as string;
    await KV.staging.put(`profile/version/${v}`, bytes, { metadata: versionMeta(w.keys.staging.kid, await signWith(w.keys.staging, versionSigningInput("staging", bytes))) });
    const before = await currentPointer("staging");
    const r = await publish(w, "staging", ["--rollback", v]);
    expect(r.code).toBe(EXIT.refused);
    expect(r.err).toMatch(/fails today's checks \(parse:schema:/);
    expect(await currentPointer("staging")).toEqual(before);
  });
});

describe("security: a stored version under a trusted kid that doesn't verify", () => {
  /** Stores `bytes` under `version`'s key with metadata naming the run's kid, signed by `signer` (a stranger forges it). */
  async function storeAs(version: string, bytes: Uint8Array, signer: PublishKey): Promise<void> {
    const sig = await signWith(signer, versionSigningInput("staging", bytes as Uint8Array<ArrayBuffer>));
    await KV.staging.put(`profile/version/${version}`, bytes, { metadata: versionMeta(w.keys.staging.kid, sig) });
  }
  const canonicalOf = (doc: unknown): Uint8Array => {
    const p = parseProfileDocument(JSON.stringify(doc));
    if (!p.ok) throw new Error("fixture");
    return p.canonical;
  };
  const versionFor = async (bytes: Uint8Array): Promise<string> => profileVersionFromDigest(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>))) as string;

  for (const [what, rule, forge] of [
    // The right bytes, but the signature is a stranger's under the run's kid.
    ["a forged signature", "version:signature", async (v: string, bytes: Uint8Array) => storeAs(v, bytes, await makeKey(w.keys.staging.kid))],
    // A genuine signature by the run's key, over other bytes than the version names.
    ["bytes that don't hash to its key", "version:hash", async (v: string) => storeAs(v, canonicalOf(document()), w.keys.staging)],
  ] as const) {
    it(`given a stored version naming the run's kid with ${what}, when it is rolled back to, then it is refused; when its document is published, then the copy is replaced and the command says so`, async () => {
      const first = await publishDoc(w, "staging", document());
      expect(first.code, first.text).toBe(EXIT.ok);
      const bytes = canonicalOf(secondDocument());
      const v = await versionFor(bytes);
      await forge(v, bytes);
      const before = await snapshot(KV.staging);

      const back = await publish(w, "staging", ["--rollback", v]);
      expect(back.code, back.text).toBe(EXIT.refused);
      expect(back.err).toContain(`${v} fails today's checks (${rule})`);
      expect(await snapshot(KV.staging)).toBe(before);

      const r = await publishDoc(w, "staging", secondDocument());
      expect(r.code, r.text).toBe(EXIT.ok);
      expect(r.out).toContain(`replacing stored version ${v}: it doesn't verify (${rule})`);
      expect(versionOf(r.out)).toBe(v);
      const s = await served("staging", w.keys.staging);
      expect(s.ok && s.version).toBe(v);
    });
  }
});

describe("security: the run's key and its verifying set must agree", () => {
  it("given TONIC_PUBLISH_VERIFYING_KEYS holding another public key under the run's kid, when the command runs, then it stops on configuration and writes nothing", async () => {
    const other = await makeKey(w.keys.staging.kid);
    const r = await publishDoc(w, "staging", document(), [], { verifying: keySet(other) });
    expect(r.code).toBe(EXIT.usage);
    expect(r.err).toMatch(/TONIC_PUBLISH_VERIFYING_KEYS doesn't hold the publish key's public half under TONIC_PUBLISH_KID/);
    expect(w.api.calls).toEqual([]);
  });

  it("given a verifying set without the run's kid, then it stops the same way", async () => {
    const r = await publishDoc(w, "staging", document(), [], { verifying: keySet(await makeKey("tonic-staging-9")) });
    expect(r.code).toBe(EXIT.usage);
    expect(w.api.calls).toEqual([]);
  });
});

describe("security: the KV token alone can't add words", () => {
  it("given a KV write token without the signing key, when used to write a version, then Tonic refuses to serve it (TON-0002)", async () => {
    const stranger = await makeKey("tonic-staging-1");
    await plant("staging", secondDocument(), stranger);
    const s = await served("staging", w.keys.staging);
    expect(s.ok).toBe(false);
    expect(!s.ok && s.reason).toBe("pointer:signature");
  });

  it("given an attacker who can push to the content source but is not the required reviewer, when they push, then production never serves a version not signed by the production key", async () => {
    // The staging job holds staging's seed and an account-wide KV token; it can run the command against production.
    await publishDoc(w, "staging", secondDocument());
    const r = await publishDoc(w, "production", secondDocument(), [], { key: w.keys.staging, verifying: keySet(w.keys.staging) });
    expect(r.code, r.text).toBe(EXIT.ok);
    const s = await served("production", w.keys.production);
    expect(s.ok).toBe(false);
    expect(!s.ok && s.reason).toBe("pointer:unknown-kid");
  });

  it("given a version and pointer signed with staging's key written into production's namespace, then production serves nothing from them and the publish command refuses to keep or re-sign them, and says it is replacing a pointer it can't verify", async () => {
    await publishDoc(w, "staging", document());
    const planted = await plant("production", secondDocument(), w.keys.staging, "staging");
    expect((await served("production", w.keys.production)).ok).toBe(false);
    const rot = await publish(w, "production", ["--rotate-key"]);
    expect(rot.code).toBe(EXIT.refused);
    expect(rot.err).toMatch(/current pointer doesn't verify/);
    const before = await snapshot(KV.production);
    const dry = await publishDoc(w, "production", document(), ["--dry-run"]);
    expect(dry.out).toMatch(/replacing current pointer: it doesn't verify under production's keys \(pointer:environment\)/);
    expect(await snapshot(KV.production)).toBe(before);
    const r = await publishDoc(w, "production", document());
    expect(r.code, r.text).toBe(EXIT.ok);
    expect(r.out).toMatch(/replacing current pointer: it doesn't verify under production's keys \(pointer:environment\)/);
    const s = await served("production", w.keys.production);
    expect(s.ok && s.version).toBe(versionOf(r.out));
    expect(s.ok && s.version).not.toBe(planted);
    const rb = await publish(w, "production", ["--rollback", planted]);
    expect(rb.code).toBe(EXIT.refused);
  });

  it("given production repointed at an older production-signed version (the documented residual), then it is served until the key is rotated and the intended document published", async () => {
    await publishDoc(w, "staging", document());
    const v1 = versionOf((await publishDoc(w, "production", document())).out);
    await publishDoc(w, "staging", secondDocument());
    const v2 = versionOf((await publishDoc(w, "production", secondDocument())).out);
    const p = w.keys.production;
    await KV.production.put("profile/current", pointerText({ environment: "production", version: v1 as never, kid: p.kid, signature: await signWith(p, pointerSigningInput("production", v1 as never)) }));
    const residual = await served("production", p);
    expect(residual.ok && residual.version).toBe(v1);
    const fresh = await makeKey("tonic-production-2");
    const r = await publishDoc(w, "production", secondDocument(), [], { key: fresh, verifying: keySet(fresh, p) });
    expect(r.code, r.text).toBe(EXIT.ok);
    expect((await served("production", fresh)).ok && (await served("production", fresh))).toMatchObject({ version: v2 });
    const signed = await signWith(p, pointerSigningInput("production", v1 as never));
    await KV.production.put("profile/current", pointerText({ environment: "production", version: v1 as never, kid: p.kid, signature: signed }));
    expect((await served("production", fresh)).ok).toBe(false);
  });

  it("given a production publish, when staging's pointer is unsigned or signed by another key, then it is refused", async () => {
    const stranger = await makeKey("tonic-staging-1");
    await plant("staging", document(), stranger);
    const r = await publishDoc(w, "production", document());
    expect(r.code).toBe(EXIT.refused);
    expect(r.err).toMatch(/not staging's current version .*staging's pointer doesn't verify/);
    await KV.staging.put("profile/current", "{}");
    const r2 = await publishDoc(w, "production", document());
    expect(r2.code).toBe(EXIT.refused);
    expect(await currentPointer("production")).toBeNull();
  });
});

describe("security: the publish credential and signing key never show", () => {
  it("given the publish credential or signing key, when the command runs or fails, then neither appears in output, errors or logs", async () => {
    const seed = w.keys.staging.seed;
    const token = w.tokens.staging;
    const all: string[] = [];
    const take = (r: { text: string }) => all.push(r.text);
    take(await publishDoc(w, "staging", document()));
    take(await publishDoc(w, "staging", document()));
    take(await publishDoc(w, "staging", secondDocument(), ["--dry-run"]));
    take(await publishDoc(w, "staging", document((d) => (d.as_of = "nope"))));
    take(await publish(w, "staging", ["--rollback", "nope"]));
    take(await publish(w, "staging", ["--withdraw", `${"Q".repeat(42)}A`]));
    w.api.failNext(() => true, 500);
    take(await publishDoc(w, "staging", secondDocument()));
    w.api.revoked.add(token);
    take(await publishDoc(w, "staging", secondDocument()));
    w.api.revoked.clear();
    // A transport error whose message carries the request (as some fetch errors do).
    const leaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      throw new Error(`connect failed for ${String(input)} with ${JSON.stringify(init?.headers ?? {})}`);
    }) as typeof fetch;
    take(await publishDoc(w, "staging", secondDocument(), [], { fetch: leaky }));
    // A kid that disagrees with the verifying set, a malformed seed, a missing token.
    take(await publishDoc(w, "staging", secondDocument(), [], { verifying: keySet(await makeKey("tonic-staging-1")) }));
    take(await publishDoc(w, "staging", secondDocument(), [], { env: { TONIC_PUBLISH_PRIVATE_KEY: `${seed}x` } }));
    take(await publishDoc(w, "staging", secondDocument(), [], { env: { CLOUDFLARE_KV_TOKEN: undefined } }));
    const text = all.join("\n");
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain(seed);
    expect(text).not.toContain(token);
    expect(text).not.toContain(base64url(new TextEncoder().encode(seed)));
  });

  it("given a run under GitHub Actions, then the seed and token are registered as masks and appear only on those lines", async () => {
    const r = await publishDoc(w, "staging", document(), [], { env: { GITHUB_ACTIONS: "true" } });
    expect(r.code, r.text).toBe(EXIT.ok);
    const lines = r.text.split("\n");
    expect(lines).toContain(`::add-mask::${w.keys.staging.seed}`);
    expect(lines).toContain(`::add-mask::${w.tokens.staging}`);
    for (const l of lines.filter((x) => !x.startsWith("::add-mask::"))) {
      expect(l).not.toContain(w.keys.staging.seed);
      expect(l).not.toContain(w.tokens.staging);
    }
  });

  it("given --dry-run, then nothing at all is written: no version, pointer, history repair or prune", async () => {
    await publishDoc(w, "staging", document());
    await KV.staging.delete("profile/history");
    const before = await snapshot(KV.staging);
    const writes = w.api.writes().length;
    for (const argv of [["--dry-run", "profile.json"], ["--prune", "--dry-run"], ["--rotate-key", "--dry-run"]]) {
      w.files.set("profile.json", docBytes(secondDocument()));
      const r = await publish(w, "staging", argv);
      expect(r.code, r.text).toBe(EXIT.ok);
    }
    expect(w.api.writes().length).toBe(writes);
    expect(await snapshot(KV.staging)).toBe(before);
    expect(await versionKeys("staging")).toHaveLength(1);
  });
});
