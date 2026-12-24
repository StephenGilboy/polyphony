// Antiphon's send limits (ANT-0003 PR 3, D-97). Pure. The numbers are deploy
// config (D-06): ANTIPHON_SEND_LIMITS, which ANT-0008 fills from
// POLYPHONY_ANTIPHON_SEND_LIMITS; none is in the repo. Missing or invalid,
// every send is refused (fail closed). The burst limit is the Rate Limiting
// binding's own (per location, approximate); the hourly, daily and global
// daily limits are exact D1 counts checked inside the send's own batch.

export type SendLimits = {
  /** The burst binding's number; read here only so the config is whole (ANT-0008 fills the binding from it). */
  readonly burst_per_minute: number;
  readonly per_hour: number;
  readonly per_day: number;
  readonly global_per_day: number;
  readonly duplicate_window_minutes: number;
};

const KEYS = ["burst_per_minute", "per_hour", "per_day", "global_per_day", "duplicate_window_minutes"] as const;
const MAX = 1_000_000;

/**
 * The send limits from their config text, or null: exactly these keys, each
 * a whole number from 1 to a million. The duplicate window may not be longer
 * than `spamMinutes`, how long Spam is kept: a repeat of a text would get a
 * new reference only once the first was deleted as Spam, which its sender
 * must not learn (D-447).
 */
export function parseSendLimits(text: unknown, spamMinutes: number): SendLimits | null {
  if (typeof text !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== KEYS.length || !KEYS.every((k) => Object.hasOwn(v, k))) return null;
  if (!KEYS.every((k) => Number.isSafeInteger(v[k]) && (v[k] as number) >= 1 && (v[k] as number) <= MAX)) return null;
  if ((v.duplicate_window_minutes as number) > spamMinutes) return null;
  return v as SendLimits;
}

/** One exact count: its key, the start of its window (seconds) and which limit holds it. */
export type CountWindow = { readonly key: string; readonly start: number; readonly limit: "per_hour" | "per_day" | "global_per_day" };

const HOUR = 3600;
const DAY = 86_400;

/** The three counts a send from `subject` at `now` (seconds) adds to: the Subject's hour and day, and the global day. */
export function countWindows(subject: string, now: number): readonly [CountWindow, CountWindow, CountWindow] {
  const hour = Math.floor(now / HOUR) * HOUR;
  const day = Math.floor(now / DAY) * DAY;
  return [
    { key: `sender:${subject}:hour`, start: hour, limit: "per_hour" },
    { key: `sender:${subject}:day`, start: day, limit: "per_day" },
    { key: "global:day", start: day, limit: "global_per_day" },
  ];
}

/** The name of the CHECK constraint whose failure means a limit was reached (migrations/0001_antiphon.sql). */
export const LIMIT_CONSTRAINT = "antiphon_limit_reached";

/** Whether a failed batch failed on the limit constraint, and on nothing else. */
export function isLimitReached(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message.includes(`CHECK constraint failed: ${LIMIT_CONSTRAINT}`);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A Message reference from 8 random bytes the shell draws: `AN-` and 13
 * Crockford base32 characters, as antiphon-core's `MessageRef::from_random`
 * writes it (antiphon-core checks it again in `acknowledgement`).
 */
export function referenceFrom(random: Uint8Array): string {
  if (random.length !== 8) throw new RangeError("a reference takes 8 bytes");
  let n = 0n;
  for (const b of random) n = (n << 8n) | BigInt(b);
  const chars: string[] = [];
  for (let i = 0; i < 13; i++) {
    chars.unshift(CROCKFORD[Number(n & 31n)] as string);
    n >>= 5n;
  }
  return `AN-${chars.join("")}`;
}
