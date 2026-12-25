// Test-only signing keys and a Scope claims builder (CTR-0003). Importable
// only from test files: edge/.oxlintrc.json refuses it in any src/, and
// assertNoTestMaterial() fails a production bundle that carries any of it.
//
// The keys are RFC 8032 section 7.1's TEST 1 and TEST 2: published vectors,
// synthetic, never real keys, so finding them anywhere is harmless and
// recognisable.

/** Marks everything this module builds, so a bundle check can find it. */
export const TESTKIT_MARKER = "polyphony-testkit-synthetic-claims";

export type TestKey = {
  readonly kid: string;
  readonly seedHex: string;
  readonly publicKeyHex: string;
  /** The private JWK Web Crypto imports (kty OKP, crv Ed25519). */
  readonly jwk: { readonly kty: "OKP"; readonly crv: "Ed25519"; readonly d: string; readonly x: string };
};

/** RFC 8032 section 7.1, TEST 1. */
export const TEST_KEY: TestKey = {
  kid: "test-1",
  seedHex: "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
  publicKeyHex: "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
  jwk: {
    kty: "OKP",
    crv: "Ed25519",
    d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A",
    x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
  },
};

/** RFC 8032 section 7.1, TEST 2: "another key in the set". */
export const OTHER_TEST_KEY: TestKey = {
  kid: "test-2",
  seedHex: "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
  publicKeyHex: "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
  jwk: {
    kty: "OKP",
    crv: "Ed25519",
    d: "TM0Imyj_ltqdtsNG7BFOD1uKMZ81q6Yk2oz27U-4pvs",
    x: "PUAXw-hDiVqStwqnTRt-vJyYLM8uxJaMwM1V8Sr0Zgw",
  },
};

export const TEST_KEYS: readonly TestKey[] = [TEST_KEY, OTHER_TEST_KEY];

export const TEST_ISSUER = "https://cadence.example.test/mcp";

/** The test Fermata issuer on TEST_ISSUER's origin: what Cadence's metadata names as its authorization server in tests (CAD-0003). */
export const TEST_AUTHORIZATION_SERVER = "https://cadence.example.test/oauth";
export const TEST_SUBJECT = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
export const TEST_NOW = 1_765_000_000;

export function bytesOfHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** Scope claims as they travel (the generated ScopeClaims type's shape). */
export type TestClaims = {
  issuer: string;
  audience: string;
  /** The one call they are for (CTR-0011): whoever signs them adds it, and none can be signed without it. */
  call?: { sha256: string; tool: string };
  subject: string;
  grant: string;
  scopes: string[];
  issued_at: number;
  expires_at: number;
  request: string;
};

/**
 * Valid claims for `audience` (default echo, Scope echo:read), issued at
 * TEST_NOW for 30 seconds, with any field overridden, but for the call they
 * are for (namedCall makes it). The request id,
 * "testkit-synthetic", is part of TESTKIT_MARKER, so built claims are
 * recognisable in a bundle.
 */
export function testClaims(overrides: Partial<TestClaims> = {}): TestClaims {
  return {
    issuer: TEST_ISSUER,
    audience: "echo",
    subject: TEST_SUBJECT,
    grant: "grant-1",
    scopes: ["echo:read"],
    issued_at: TEST_NOW,
    expires_at: TEST_NOW + 30,
    request: "testkit-synthetic",
    ...overrides,
  };
}

/** The texts sent beside the claims, as they cross the service binding; null or undefined is absent. */
export type TestCallTexts = {
  readonly argsJson: string;
  readonly metaJson?: string | null | undefined;
  readonly requestState?: string | null | undefined;
  readonly inputResponsesJson?: string | null | undefined;
};

/**
 * The `call` of claims for `tool` with `texts` (CTR-0011, D-409), hashed here
 * with Web Crypto from the rule Counterpoint documents, not by Counterpoint:
 * a test that signs it and has it accepted checks the two against each other.
 */
export async function namedCall(tool: string, texts: TestCallTexts): Promise<{ sha256: string; tool: string }> {
  const utf8 = new TextEncoder();
  const input: number[] = [...utf8.encode("polyphony-call-texts-v1")];
  for (const t of [texts.argsJson, texts.metaJson, texts.requestState, texts.inputResponsesJson]) {
    if (t === null || t === undefined) {
      input.push(0);
      continue;
    }
    const bytes = utf8.encode(t);
    const length = new Uint8Array(8);
    new DataView(length.buffer).setBigUint64(0, BigInt(bytes.length));
    input.push(1, ...length);
    for (const b of bytes) input.push(b);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(input)));
  return { sha256: Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join(""), tool };
}

function base64(bytes: Uint8Array<ArrayBuffer>, url: boolean): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const s = btoa(bin);
  return url ? s.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "") : s;
}

/** Every form a test key's bytes could take in a bundle. */
function needles(): string[] {
  const out = [TESTKIT_MARKER, "testkit-synthetic"];
  for (const key of TEST_KEYS) {
    for (const hex of [key.seedHex, key.publicKeyHex]) {
      const bytes = bytesOfHex(hex);
      out.push(hex, hex.toUpperCase(), base64(bytes, true), base64(bytes, false));
      out.push(Array.from(bytes).join(","), Array.from(bytes).join(", "));
    }
  }
  return out;
}

/**
 * Throws, naming what it found, if a bundle's text holds a test key (seed or
 * public key, as hex, base64, base64url or a byte list) or the claims
 * builder's marker. A Worker story runs it on its production bundle.
 */
export function assertNoTestMaterial(bundleText: string): void {
  const found = needles().filter((n) => bundleText.includes(n));
  if (found.length > 0) {
    throw new Error(`the bundle holds test material (${found.length} matches, first: ${found[0]?.slice(0, 12)}...)`);
  }
}
