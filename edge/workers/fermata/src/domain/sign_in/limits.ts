// Sign-in limits (FER-0003 PR 3, D-268). Pure. Per normalised email: an
// exact count of the links made in a window, read with the guarded insert
// (D1). Per grouped IP: the Rate Limiting binding, keyed by the group's
// keyed hash, so neither the IP nor its group is ever stored or logged. The
// numbers are deploy config (D-06), never a default here.

/** The per-email limit: at most `count` links per address in `windowSeconds`. */
export type SignInLimits = { readonly perEmail: { readonly count: number; readonly windowSeconds: number } };

const COUNT = { min: 1, max: 100 };
const WINDOW = { min: 60, max: 86_400 };

const within = (v: unknown, b: { min: number; max: number }): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= b.min && v <= b.max;

/** Reads FERMATA_SIGN_IN_LIMITS: `{"per_email":{"count":n,"window_seconds":s}}`, exactly those keys, each in its bounds; else null. */
export function parseSignInLimits(raw: unknown): SignInLimits | null {
  if (typeof raw !== "string") return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v) || Object.keys(v).join() !== "per_email") return null;
  const e = (v as { per_email: unknown }).per_email;
  if (e === null || typeof e !== "object" || Array.isArray(e) || Object.keys(e).sort().join() !== "count,window_seconds") return null;
  const { count, window_seconds } = e as { count: unknown; window_seconds: unknown };
  if (!within(count, COUNT) || !within(window_seconds, WINDOW)) return null;
  return Object.freeze({ perEmail: Object.freeze({ count, windowSeconds: window_seconds }) });
}

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function v4Group(ip: string): string | null {
  const m = ip.match(V4);
  if (m === null) return null;
  const parts = m.slice(1, 4).map(Number);
  if (parts.some((p) => p > 255) || Number(m[4]) > 255) return null;
  return `v4:${parts.join(".")}`;
}

function v6Group(ip: string): string | null {
  if (!/^[0-9a-fA-F:]{2,39}$/.test(ip)) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] === "" ? [] : (halves[0] ?? "").split(":");
  const tail = halves.length === 2 ? (halves[1] === "" ? [] : (halves[1] ?? "").split(":")) : [];
  const missing = 8 - head.length - tail.length;
  if ((halves.length === 2 && missing < 1) || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  const hex = groups.map((g) => Number.parseInt(g, 16).toString(16).padStart(4, "0"));
  // A /56: the first three groups and the high byte of the fourth.
  return `v6:${hex.slice(0, 3).join(":")}:${(hex[3] ?? "").slice(0, 2)}`;
}

/** The group an address counts in: IPv4 /24 (an IPv4-mapped IPv6 address too), IPv6 /56. A missing or malformed address counts in one shared group, "none". */
export function ipGroup(ip: string | null): string {
  if (ip === null) return "none";
  // An IPv4-mapped IPv6 address (::ffff:a.b.c.d) counts in its IPv4 /24, so dual-stack clients don't share "none".
  const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped !== null) return v4Group(mapped[1] ?? "") ?? "none";
  return v4Group(ip) ?? v6Group(ip) ?? "none";
}
