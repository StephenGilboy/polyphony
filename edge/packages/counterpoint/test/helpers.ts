// Shared set-up for the Workers-pool tests: the testkit's keys as a
// verifying key set and signers, and a Motif manifest.
import {
  CONTRACT_VERSION,
  type Result,
  type Signer,
  type VerifyingKeys,
  createVerifyingKeys,
  importSigningKey,
} from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY, type TestKey, bytesOfHex } from "@polyphony/testkit/claims";

export function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

export function errorOf<T>(r: Result<T>): { type: string; detail?: unknown } {
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  return r.error as { type: string; detail?: unknown };
}

export function keyEntry(key: TestKey) {
  return { kid: key.kid, publicKey: bytesOfHex(key.publicKeyHex) };
}

export async function testKeys(): Promise<VerifyingKeys> {
  return value(await createVerifyingKeys(TEST_ISSUER, [keyEntry(TEST_KEY), keyEntry(OTHER_TEST_KEY)]));
}

export async function signer(key: TestKey, keys: VerifyingKeys): Promise<Signer> {
  return value(await importSigningKey(key.jwk, key.kid, keys));
}

export function manifestJson(motif: string, tools: [name: string, scope: string][], contract = CONTRACT_VERSION): string {
  return JSON.stringify({
    motif,
    contract,
    tools: tools.map(([name, scope]) => ({
      name,
      description: "A tool.",
      input_schema: { type: "object" },
      required_scope: scope,
    })),
  });
}

export const ECHO = manifestJson("echo", [
  ["echo.say", "echo:read"],
  ["echo.write", "echo:write"],
]);

/**
 * An attacker's own Ed25519 key, labelled with a kid the real set holds: its
 * own one-key set under the test issuer, and a signer for it.
 */
export async function attackerKey(kid = TEST_KEY.kid): Promise<{ keys: VerifyingKeys; signer: Signer; publicKey: Uint8Array; jwk: JsonWebKey }> {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const keys = value(await createVerifyingKeys(TEST_ISSUER, [{ kid, publicKey }]));
  return { keys, signer: value(await importSigningKey(jwk, kid, keys)), publicKey, jwk };
}

const BUILTIN_PROTOTYPES = new Set<unknown>([
  Object.prototype,
  Function.prototype,
  Array.prototype,
  Map.prototype,
  Set.prototype,
  WeakMap.prototype,
  Promise.prototype,
  Object.getPrototypeOf(Uint8Array.prototype),
  Uint8Array.prototype,
  CryptoKey.prototype,
]);

/**
 * Every value reachable from `root` the way a caller could reach it: own
 * properties (string and symbol keys, getters read), prototypes that aren't
 * built-ins, and the results of the zero-argument methods those prototypes
 * define.
 */
export function reachable(root: unknown): unknown[] {
  const seen = new Set<unknown>();
  const queue: unknown[] = [root];
  while (queue.length > 0) {
    const v = queue.shift();
    if (v === null || (typeof v !== "object" && typeof v !== "function") || seen.has(v) || BUILTIN_PROTOTYPES.has(v)) continue;
    seen.add(v);
    for (const key of Reflect.ownKeys(v)) {
      const d = Reflect.getOwnPropertyDescriptor(v, key);
      if (d === undefined) continue;
      if ("value" in d) queue.push(d.value);
      if (d.get) {
        try {
          queue.push(d.get.call(v));
        } catch {
          // A getter that refuses this receiver gives nothing.
        }
      }
    }
    const proto = Object.getPrototypeOf(v) as unknown;
    if (proto !== null && !BUILTIN_PROTOTYPES.has(proto)) {
      queue.push(proto);
      for (const key of Reflect.ownKeys(proto as object)) {
        const d = Reflect.getOwnPropertyDescriptor(proto as object, key);
        if (key === "constructor" || d === undefined || typeof d.value !== "function" || d.value.length !== 0) continue;
        try {
          queue.push(d.value.call(v));
        } catch {
          // Likewise.
        }
      }
    }
  }
  return [...seen];
}
