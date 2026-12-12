// Fermata's OAuth log lines: fixed fields only. Never a token, code,
// verifier, email or anything a client sent (security: secrets never leak).
export type OAuthErrorReport = { readonly code: string; readonly status: number; readonly internal: { readonly category: string; readonly reason: string } };

const SLUG = /^[a-z0-9_-]{1,64}$/;
const slug = (s: unknown): string => (typeof s === "string" && SLUG.test(s) ? s : "other");

/** One line for an OAuth error the library reported: its category, reason, code and status. */
export function logOAuthError(e: OAuthErrorReport): void {
  console.error(JSON.stringify({ event: "oauth_error", category: slug(e.internal?.category), reason: slug(e.internal?.reason), code: slug(e.code), status: Number.isSafeInteger(e.status) ? e.status : 0 }));
}

/** One line for something Fermata itself refused or failed at, by a fixed name. */
export function logFermata(event: string): void {
  console.error(JSON.stringify({ event: slug(event) }));
}

const SETTING = /^[A-Z][A-Z0-9_]{0,63}$/;

/** One line for settings Fermata can't serve without: the event and the settings' names (never their values). */
export function logFermataSettings(event: string, settings: readonly string[]): void {
  console.error(JSON.stringify({ event: slug(event), settings: settings.map((s) => (SETTING.test(s) ? s : "other")) }));
}

const MAIL_CODE = /^E_[A-Z_]{1,40}$/;

/** One line for a failure that came with a service's error code (Email Service's E_*); anything else logs as "other". */
export function logFermataCode(event: string, code: unknown): void {
  console.error(JSON.stringify({ event: slug(event), code: typeof code === "string" && MAIL_CODE.test(code) ? code : "other" }));
}
