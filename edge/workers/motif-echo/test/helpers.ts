// Shared set-up for a Motif's Workers-pool tests (generic: the Motif
// template carries this file unchanged). Claims are signed with the
// testkit's keys through @polyphony/counterpoint, as Cadence signs them.
import { type Signer, createVerifyingKeys, importSigningKey, signClaims } from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, type TestClaims, type TestKey, bytesOfHex, testClaims } from "@polyphony/testkit/claims";
import { exports } from "cloudflare:workers";

/** A Motif as Cadence sees it over a service binding; arguments typed loosely, as RPC lets any caller send them. */
export type MotifRpc = {
  manifest(): Promise<string>;
  call(signedClaims: unknown, tool: unknown, argsJson: unknown): Promise<string>;
};

/** A real service binding to one of this Worker's own entrypoints (the pool's loopback `exports`). */
export function binding(entrypoint: string): MotifRpc {
  const e = (exports as Record<string, unknown>)[entrypoint];
  if (e === undefined) throw new Error(`no entrypoint ${entrypoint}`);
  return e as MotifRpc;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Claims for `audience` (default the testkit's: echo, echo:read) issued now for 30 seconds. */
export function claimsNow(overrides: Partial<TestClaims> = {}): TestClaims {
  const now = nowSeconds();
  return testClaims({ issued_at: now, expires_at: now + 30, ...overrides });
}

async function signerFor(key: TestKey, kid: string): Promise<Signer> {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid, publicKey: bytesOfHex(key.publicKeyHex) }]);
  if (!keys.ok) throw new Error(`key set refused: ${keys.error.type}`);
  const signer = await importSigningKey(key.jwk, kid, keys.value);
  if (!signer.ok) throw new Error(`signing key refused: ${signer.error.type}`);
  return signer.value;
}

/** Signs `claims` with `key`, labelled with `kid` (default the key's own). */
export async function sign(claims: TestClaims, key: TestKey = TEST_KEY, kid: string = key.kid): Promise<string> {
  const signed = await signClaims(claims, await signerFor(key, kid));
  if (!signed.ok) throw new Error(`signing refused: ${signed.error.type}`);
  return signed.value;
}

/** A Tool result from its JSON text. */
export type Result = { kind: "ok"; content: { type: string; text: string }[] } | { kind: "err"; code: string; message: string };

export function result(json: string): Result {
  return JSON.parse(json) as Result;
}

export const REFUSED: Result = { kind: "err", code: "internal", message: "refused" };

export function text(t: string): Result {
  return { kind: "ok", content: [{ type: "text", text: t }] };
}

/** A JWK Set of Ed25519 public keys, as a Motif's CADENCE_VERIFYING_KEYS holds it. */
export function keySet(...keys: { kid: string; x: string }[]): string {
  return JSON.stringify({ keys: keys.map((k) => ({ kty: "OKP", crv: "Ed25519", kid: k.kid, x: k.x })) });
}

/** Every line `console.log` got while `run` ran. */
export async function logsOf(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    await run();
  } finally {
    console.log = original;
  }
  return lines;
}
