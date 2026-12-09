// The Profile document's types (TON-0001): what parse.ts returns. Readonly
// all the way down; values are frozen.

declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

/** Plain text that passed text.ts's rules. */
export type SafeText = Brand<string, "SafeText">;
/** An https URL that passed link.ts's rules. */
export type HttpsUrl = Brand<string, "HttpsUrl">;
/** A month, "2024-03". */
export type YearMonth = Brand<string, "YearMonth">;
/** A date, "2026-11-30". */
export type IsoDate = Brand<string, "IsoDate">;
/** The base64url (no padding) SHA-256 of a document's canonical bytes; the shell hashes (D-30). */
export type ProfileVersion = Brand<string, "ProfileVersion">;

export type HttpsLink = { readonly label: SafeText; readonly url: HttpsUrl };

export type Source =
  | { readonly kind: "public"; readonly link: HttpsLink }
  | { readonly kind: "agent_review"; readonly reviewed: SafeText; readonly month: YearMonth }
  | { readonly kind: "owner" };

export type Sourced = { readonly text: SafeText; readonly sources: readonly Source[] };

export type Person = {
  readonly name: SafeText;
  readonly headline: Sourced;
  readonly summary: Sourced;
  readonly region?: SafeText;
  readonly links: readonly HttpsLink[];
};

export type Role = {
  readonly organisation: SafeText;
  readonly title: SafeText;
  readonly start: YearMonth;
  readonly end?: YearMonth;
  readonly summary: SafeText;
  readonly highlights: readonly Sourced[];
  readonly skills: readonly SafeText[];
  readonly sources: readonly Source[];
};

export type SkillGroup = { readonly area: SafeText; readonly items: readonly SafeText[]; readonly sources: readonly Source[] };

export type Project = {
  readonly name: SafeText;
  readonly summary: SafeText;
  readonly links: readonly HttpsLink[];
  readonly skills: readonly SafeText[];
  readonly sources: readonly Source[];
};

export type ReviewFinding = { readonly statement: SafeText; readonly area: SafeText; readonly sources: readonly Source[] };

export type ProfileDocument = {
  readonly schema: 1;
  readonly synthetic: boolean;
  readonly as_of: IsoDate;
  readonly person: Person;
  readonly roles: readonly Role[];
  readonly skills: readonly SkillGroup[];
  readonly projects: readonly Project[];
  readonly review_findings: readonly ReviewFinding[];
  readonly contact: readonly HttpsLink[];
};

// 42 characters, then one whose two low bits are zero: the one spelling of 32 bytes.
const PROFILE_VERSION = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/** Whether `s` is a well-formed ProfileVersion: 43 base64url characters (32 bytes, no padding). */
export function isProfileVersion(s: unknown): s is ProfileVersion {
  return typeof s === "string" && PROFILE_VERSION.test(s);
}

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The ProfileVersion of a 32-byte SHA-256 digest the shell computed over the canonical bytes, or null for any other length. */
export function profileVersionFromDigest(digest: Uint8Array): ProfileVersion | null {
  if (digest.length !== 32) return null;
  let out = "";
  for (let i = 0; i < digest.length; i += 3) {
    const n = ((digest[i] ?? 0) << 16) | ((digest[i + 1] ?? 0) << 8) | (digest[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((digest.length - i) * 8) / 6));
    for (let k = 0; k < chars; k++) out += B64URL[(n >> (18 - 6 * k)) & 63];
  }
  return out as ProfileVersion;
}
