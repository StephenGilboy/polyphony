// Reading the keys and settings the deploy gives each side: a data Worker's
// signing key and settings, and the public halves whoever judges a copy
// holds. A refusal names what is wrong and never repeats the text.
import { BackupError } from "../domain/error.ts";
import { type IndexSigner, type IndexVerifier, type RecoveryRecipient, isHybrid } from "./seal.ts";

/** What a data Worker needs to know to copy itself (the deploy's `{{backup-settings}}`). */
export interface BackupSettings {
  /** The commit it was deployed from. */
  readonly commit: string;
  readonly recipients: readonly RecoveryRecipient[];
  /** Each store's own identity (a D1 or KV id, a bucket's name), by binding. */
  readonly resources: Readonly<Record<string, string>>;
}

type Json = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const hasTexts = (v: unknown, names: readonly string[]): v is Json => isObject(v) && names.every((n) => typeof v[n] === "string" && v[n] !== "");

function json(text: unknown, what: string): Json {
  let value: unknown;
  try {
    value = JSON.parse(typeof text === "string" ? text : "");
  } catch {
    // JSON.parse's own error quotes the text.
  }
  if (!isObject(value)) throw new BackupError(`${what} can't be read`);
  return value;
}

export function parseSettings(text: unknown): BackupSettings {
  const s = json(text, "the backup settings");
  const { commit, recipients, resources } = s;
  if (typeof commit !== "string" || !Array.isArray(recipients) || recipients.length === 0 || !recipients.every((r) => hasTexts(r, ["id", "recipient"]) && isHybrid(r as unknown as RecoveryRecipient)) || !isObject(resources) || !hasTexts(resources, Object.keys(resources))) {
    throw new BackupError("the backup settings can't be read");
  }
  return { commit, recipients: recipients as unknown as RecoveryRecipient[], resources: resources as Record<string, string> };
}

async function ed25519(jwk: Json, usage: "sign" | "verify", what: string): Promise<CryptoKey> {
  try {
    const { x, d } = jwk;
    return await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x, ...(usage === "sign" ? { d } : {}) } as JsonWebKey, "Ed25519", false, [usage]);
  } catch {
    throw new BackupError(`${what} can't be read`);
  }
}

/** A Worker's own signing key: the private JWK the deploy puts in BACKUP_SIGNING_KEY. */
export async function parseSigner(text: unknown): Promise<IndexSigner> {
  const jwk = json(text, "the backup signing key");
  if (!hasTexts(jwk, ["kid", "x", "d"])) throw new BackupError("the backup signing key can't be read");
  return { kid: jwk["kid"] as string, key: await ed25519(jwk, "sign", "the backup signing key") };
}

/** Every public half whose copies still count: POLYPHONY_BACKUP_VERIFYING_KEYS' `current`, then `accepted`. */
export async function parseVerifiers(text: unknown): Promise<IndexVerifier[]> {
  const what = "the backup verifying keys";
  const { current, accepted } = json(text, what);
  if (!Array.isArray(current) || !Array.isArray(accepted)) throw new BackupError(`${what} can't be read`);
  return Promise.all(
    [...(current as unknown[]), ...(accepted as unknown[])].map(async (k) => {
      if (!hasTexts(k, ["component", "kid", "x"])) throw new BackupError(`${what} can't be read`);
      return { component: k["component"] as string, kid: k["kid"] as string, key: await ed25519(k, "verify", what) };
    }),
  );
}
