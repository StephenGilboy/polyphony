// The safety log's entries (OPS-0005, D-398): what a restore of an older
// copy must not undo, kept outside D1. Pure. An entry holds times, ids and a
// SubjectId, never an email, a code or a hash of one. Its key names the fact
// it records, so writing the same fact twice writes one entry.

export type SafetyFact =
  /** Someone used Forget me. */
  | { readonly kind: "forgotten"; readonly at: number; readonly id: string; readonly subject: string }
  /** An authenticator was enrolled over the starting secret with this fingerprint. */
  | { readonly kind: "authenticator"; readonly at: number; readonly id: string; readonly replacesFp: string }
  | { readonly kind: "backup-set"; readonly at: number; readonly id: string }
  /** `id` is the guess that spent it, never the code. */
  | { readonly kind: "backup-spent"; readonly at: number; readonly id: string }
  /** `id` is the Lockdown row's own. */
  | { readonly kind: "lockdown"; readonly at: number; readonly id: string; readonly state: "on" | "off" };

/** Everything the log holds is under this, which is what a copy takes. */
export const SAFETY_LOG_PREFIX = "log/";

/** How long the bucket keeps an entry: as long as the oldest copy it could be needed for (the bucket's own rule, in infra/roots). */
export const SAFETY_LOG_DAYS = 90;

/** The hourly run adds only facts younger than this, so it never puts back what the bucket has just deleted. */
export const REFILL_SECONDS = (SAFETY_LOG_DAYS - 1) * 86_400;

/** Lockdown rows count from one again in a new database, so their time is part of what names them. */
export function safetyKey(f: SafetyFact): string {
  return `${SAFETY_LOG_PREFIX}${f.kind}/${f.kind === "lockdown" ? `${f.at}-${f.id}-${f.state}` : f.id}.json`;
}

export function safetyBody(f: SafetyFact): string {
  return JSON.stringify({ v: 1, ...f });
}
