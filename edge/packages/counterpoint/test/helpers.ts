// Shared set-up for the Workers-pool tests: the testkit's keys as a
// verifying key set and signers, and a Motif manifest.
import {
  CONTRACT_VERSION,
  type CallTexts,
  type ReceivedCall,
  type Result,
  type ScopeClaims,
  type Signer,
  type VerifyingKeys,
  createVerifyingKeys,
  importSigningKey,
} from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY, type TestClaims, type TestKey, bytesOfHex, testClaims } from "@polyphony/testkit/claims";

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

/** The digest of NO_TEXTS, worked out outside Counterpoint. */
const NO_TEXTS_DIGEST = "98ee13bce9750b748b4eaaab06540232aa660a25a3115128502d235c3b05ef85";

/** The testkit's claims, for a call to `tool` (default echo.say) with NO_TEXTS. */
export function callClaims(overrides: Partial<TestClaims> = {}, tool = "echo.say"): ScopeClaims {
  return { ...testClaims(overrides), call: { sha256: NO_TEXTS_DIGEST, tool } };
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
 * built-ins with their `constructor`, the results of the zero-argument methods
 * those prototypes define, and what every reached function (statics and
 * constructors included) gives when called with any reached object.
 */
export function reachable(root: unknown): unknown[] {
  const seen = new Set<unknown>();
  const queue: unknown[] = [root];
  const tried = new Set<string>();
  const pairs = new Map<unknown, number>();
  const id = (v: unknown) => {
    if (!pairs.has(v)) pairs.set(v, pairs.size);
    return pairs.get(v);
  };
  for (let round = 0; queue.length > 0 && round < 4; round++) {
    // By index: shift() moves the rest of the queue each time, and it holds tens of thousands (FU-953).
    for (let i = 0; i < queue.length; i++) {
      const v = queue[i];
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
          if (d === undefined || typeof d.value !== "function" || d.value.length !== 0) continue;
          try {
            queue.push(d.value.call(v));
          } catch {
            // Likewise (a class constructor refuses a call without new).
          }
        }
      }
    }
    queue.length = 0;
    // Every reached function, called with each reached object as its argument
    // and as its receiver: a static such as `constructor.state(keys)` that
    // hands back private state shows up here. The last round's results are
    // dropped, but its calls still count: one can put a raw handle on an object
    // that another root shows (FU-953).
    const values = [...seen];
    for (const f of values) {
      if (typeof f !== "function") continue;
      for (const x of values) {
        if (x === f || (typeof x !== "object" && typeof x !== "function")) continue;
        const k = `${id(f)}:${id(x)}`;
        if (tried.has(k)) continue;
        tried.add(k);
        for (const call of [() => Reflect.apply(f, undefined, [x]), () => Reflect.apply(f, x, [])]) {
          try {
            queue.push(call());
          } catch {
            // Refused.
          }
        }
      }
    }
  }
  return [...seen];
}

/** Every function reachable from `roots` that `new` accepts: each class, and each constructor a prototype names. */
export function constructorsReachable(...roots: unknown[]): Function[] {
  const out = new Set<Function>();
  for (const v of roots.flatMap((r) => reachable(r))) {
    if (typeof v !== "function") continue;
    try {
      // A function `new` refuses (an arrow, a method) has no [[Construct]].
      Reflect.construct(String, [], v);
      out.add(v);
    } catch {
      // Not a constructor.
    }
  }
  // The one a returned value's own prototype names, even if the walk stopped short.
  for (const r of roots) {
    const c = (Object.getPrototypeOf(r) as { constructor?: unknown } | null)?.constructor;
    if (typeof c === "function") out.add(c);
  }
  return [...out];
}

/** A call as a Motif hands it to authorizeCall; a text left out is absent. */
export function received(tool: unknown, argsJson: unknown = "{}", metaJson?: unknown, requestState?: unknown, inputResponsesJson?: unknown): ReceivedCall {
  return { tool, argsJson, metaJson, requestState, inputResponsesJson };
}

/** The texts of a call with no arguments and nothing else. */
export const NO_TEXTS: CallTexts = { argsJson: "{}", metaJson: null, requestState: null, inputResponsesJson: null };
