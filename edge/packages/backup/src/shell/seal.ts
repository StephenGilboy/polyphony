// Sealing (age, https://age-encryption.org) and signing (Ed25519). A part is
// sealed to every recovery key, and any one of them opens it, here or with
// the standard `age` tool. Sealing to a public key says nothing about who
// did it, so the index that lists every part's hash is signed.
import { Decrypter, Encrypter } from "age-encryption";
import { fromBase64Url, toBase64Url, toHex } from "../domain/bytes.ts";
import { type CopyIndex, type Environment, indexSigningInput, parseIndex } from "../domain/copy-index.ts";
import { BackupError } from "../domain/error.ts";

/** A recovery key's public half and its id. */
export interface RecoveryRecipient {
  readonly id: string;
  /** `age1pq1...`: a post-quantum hybrid key (D-437). */
  readonly recipient: string;
}
export interface IndexSigner {
  readonly kid: string;
  readonly key: CryptoKey;
}
/** A component's public key: it verifies that component's indexes and no other's. */
export interface IndexVerifier extends IndexSigner {
  readonly component: string;
}

/** Whether a public half is of the post-quantum hybrid kind. A part sealed to one of the older kind too is only as strong as that one. */
export const isHybrid = (r: RecoveryRecipient): boolean => r.recipient.startsWith("age1pq1");

export async function seal(plain: Uint8Array, recipients: readonly RecoveryRecipient[]): Promise<Uint8Array> {
  if (recipients.length === 0) throw new BackupError("there is no recovery key to seal to");
  // The library would seal to a mix without a word.
  if (!recipients.every(isHybrid)) throw new BackupError("a recovery key is of the older kind, so nothing is sealed to it");
  try {
    const e = new Encrypter();
    for (const r of recipients) e.addRecipient(r.recipient);
    return await e.encrypt(plain);
  } catch {
    throw new BackupError("a part could not be sealed to a recovery key");
  }
}

/**
 * Opens a part with a recovery key (`AGE-SECRET-KEY-PQ-1...`). The library's
 * own errors quote a key it can't read, so none of them ever leaves here,
 * not even as a cause.
 */
export async function open(sealed: Uint8Array, identity: string): Promise<Uint8Array> {
  const d = new Decrypter();
  try {
    d.addIdentity(identity);
  } catch {
    throw new BackupError("the recovery key is not a whole, correctly typed key");
  }
  try {
    return await d.decrypt(sealed);
  } catch {
    throw new BackupError("the recovery key doesn't open this part, or the part is damaged");
  }
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)));
}

export async function signIndex(index: CopyIndex, signer: IndexSigner): Promise<Uint8Array> {
  const payload = JSON.stringify(index);
  const signature = await crypto.subtle.sign("Ed25519", signer.key, indexSigningInput(signer.kid, payload) as BufferSource);
  return new TextEncoder().encode(JSON.stringify({ kid: signer.kid, payload, signature: toBase64Url(new Uint8Array(signature)) }));
}

/** Where an index was found; it must say the same of itself. */
export interface IndexPlace {
  readonly environment: Environment;
  readonly component: string;
  readonly set: string;
}

/** The index in `bytes`, once its signature and its place both hold. Throws a BackupError otherwise. */
export async function verifyIndex(bytes: Uint8Array, verifiers: readonly IndexVerifier[], place: IndexPlace): Promise<CopyIndex> {
  let kid: unknown, payload: unknown, signature: Uint8Array<ArrayBuffer>;
  try {
    const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as Record<string, unknown>;
    ({ kid, payload } = envelope);
    signature = fromBase64Url(String(envelope["signature"]));
  } catch {
    throw new BackupError("the index is malformed");
  }
  if (typeof kid !== "string" || typeof payload !== "string") throw new BackupError("the index is malformed");
  const verifier = verifiers.find((v) => v.kid === kid && v.component === place.component);
  if (verifier === undefined) throw new BackupError("the index is signed by a key that isn't this component's");
  // workerd throws for a signature of the wrong length; Node answers false.
  const good = await crypto.subtle.verify("Ed25519", verifier.key, signature, indexSigningInput(kid, payload) as BufferSource).catch(() => false);
  if (!good) throw new BackupError("the index's signature is wrong");
  const index = parseIndex(payload);
  for (const k of ["environment", "component", "set"] as const) if (index[k] !== place[k]) throw new BackupError(`the index is for another ${k}`);
  return index;
}
