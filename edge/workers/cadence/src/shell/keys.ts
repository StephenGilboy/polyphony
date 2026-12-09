// Cadence's claim keys, once per isolate (CAD-0002; D-25, FU-270): the
// verifying key set every Motif also holds, and Cadence's signing key
// imported from its secret as a non-extractable Ed25519 CryptoKey that
// Counterpoint checked against the set. A failure is kept too, so every
// request answers 503 while the keys are missing or don't match (the
// window between a Worker's first deploy and its secrets).
import { type Signer, createVerifyingKeys, importSigningKey } from "@polyphony/counterpoint";
import type { CadenceConfig } from "../domain/config.ts";

export type Keys = { readonly ok: true; readonly signer: Signer } | { readonly ok: false; readonly reason: string };

const built = new WeakMap<object, Promise<Keys>>();

async function build(config: CadenceConfig): Promise<Keys> {
  const keys = await createVerifyingKeys(config.issuer, config.keys);
  if (!keys.ok) return { ok: false, reason: `keys:${keys.error.type}` };
  const { kid, ...jwk } = config.signingKey;
  const signer = await importSigningKey(jwk, kid, keys.value);
  if (!signer.ok) return { ok: false, reason: `signing-key:${signer.error.type}` };
  return { ok: true, signer: signer.value };
}

/** The keys for this env object, built on first use. */
export function keysFor(env: object, config: CadenceConfig): Promise<Keys> {
  let k = built.get(env);
  if (k === undefined) {
    k = build(config).catch(() => ({ ok: false, reason: "keys:exception" }) as const);
    built.set(env, k);
  }
  return k;
}
