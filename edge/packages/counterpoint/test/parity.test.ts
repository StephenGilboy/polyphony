// CTR-0003 acceptance 3 and 4: parity with Counterpoint's native signer
// (crates/counterpoint/tests/fixtures/claims_parity.json, written by
// counterpoint-wasm's claims_parity test), Web Crypto's own verdict on the
// edge-case vectors (printed for the PR notes), and verifyClaims' cost.
import { createVerifyingKeys, signClaims, verifyClaims } from "@polyphony/counterpoint";
import { TEST_KEY } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import parity from "../../../../crates/counterpoint/tests/fixtures/claims_parity.json";
import { errorOf, keyEntry, signer, value } from "./helpers";

type Edge = { name: string; needs_private_key: boolean; kid: string; public_key: number[]; signed: string; rust: string };

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Web Crypto alone, on the raw key: what Workers would do without Counterpoint's checks. */
async function webCryptoVerdict(e: Edge): Promise<string> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("raw", Uint8Array.from(e.public_key), "Ed25519", false, ["verify"]);
  } catch {
    return "import refused";
  }
  const cut = e.signed.lastIndexOf(".");
  const input = new TextEncoder().encode(e.signed.slice(0, cut));
  try {
    return (await crypto.subtle.verify("Ed25519", key, b64urlBytes(e.signed.slice(cut + 1)), input)) ? "accepted" : "refused";
  } catch {
    return "verify threw";
  }
}

describe("parity with Counterpoint's native signer", () => {
  it("verifies every claims value Rust signed", async () => {
    expect(parity.test_key.kid).toBe(TEST_KEY.kid);
    const keys = value(await createVerifyingKeys(parity.issuer, [{ kid: parity.test_key.kid, publicKey: Uint8Array.from(parity.test_key.public_key) }]));
    for (const h of parity.honest) {
      const verified = value(await verifyClaims(h.signed, keys, h.claims.audience, parity.now));
      expect(verified.claims).toEqual(h.claims);
    }
  });

  it("signs every claims value to exactly Rust's bytes, so TS-signed claims verify in Rust", async () => {
    const keys = value(await createVerifyingKeys(parity.issuer, [keyEntry(TEST_KEY)]));
    const s = await signer(TEST_KEY, keys);
    for (const h of parity.honest) {
      expect(value(await signClaims(h.claims, s))).toBe(h.signed);
    }
  });
});

describe("security: the edge-case Ed25519 vectors", () => {
  it("are refused by verifyClaims or createVerifyingKeys whenever no private key is needed; weak and mixed-order keys never enter a set", async () => {
    const verdicts: Record<string, string>[] = [];
    for (const e of parity.edge as Edge[]) {
      const set = await createVerifyingKeys(parity.issuer, [{ kid: e.kid, publicKey: Uint8Array.from(e.public_key) }]);
      let ours: string;
      if (!set.ok) {
        ours = `createVerifyingKeys refused: ${set.error.type}`;
      } else {
        const r = await verifyClaims(e.signed, set.value, "echo", parity.now);
        ours = r.ok ? "accepted" : `verifyClaims refused: ${r.error.type}`;
      }
      verdicts.push({ name: e.name, needs_private_key: String(e.needs_private_key), rust: e.rust, web_crypto_alone: await webCryptoVerdict(e), counterpoint: ours });
      if (e.kid === "edge") {
        expect(errorOf(set).type, e.name).toBe("WeakVerifyingKey");
      }
      if (!e.needs_private_key || e.kid === "edge") {
        expect(ours, e.name).not.toBe("accepted");
      }
    }
    console.log(`PARITY-VERDICTS ${JSON.stringify(verdicts)}`);
  });
});

describe("cost of verifyClaims", () => {
  it("is measured over 1,000 calls in the Workers pool (median printed for the PR notes)", async () => {
    const h = parity.honest[0];
    if (h === undefined) throw new Error("no honest vector");
    const keys = value(await createVerifyingKeys(parity.issuer, [{ kid: parity.test_key.kid, publicKey: Uint8Array.from(parity.test_key.public_key) }]));
    const times: number[] = [];
    for (let i = 0; i < 1_000; i++) {
      const start = performance.now();
      const r = await verifyClaims(h.signed, keys, h.claims.audience, parity.now);
      times.push(performance.now() - start);
      expect(r.ok).toBe(true);
    }
    times.sort((a, b) => a - b);
    const total = times.reduce((a, b) => a + b, 0);
    // workerd's timers are coarse (Spectre mitigations), so the mean is printed too.
    console.log(`VERIFY-MEDIAN-MS ${times[500]} mean=${total / times.length} total=${total}`);
  });
});
