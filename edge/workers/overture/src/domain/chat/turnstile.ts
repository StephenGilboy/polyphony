// Turnstile for the chat (OVT-0005 PR 1, D-267). Pure. A copy of Fermata's
// check (domain/sign_in/turnstile.ts) with the chat's own action: production
// checks the hostname and the action strictly; local and staging use
// Cloudflare's test pair and accept only its answer (`example.com`, no
// action). FU-754 moves both copies into one shared package.

/** The action the chat's widget sends, and production checks. */
export const CHAT_TURNSTILE_ACTION = "chat";
/** siteverify's longest token (Cloudflare's server-side validation). */
export const TURNSTILE_TOKEN_MAX = 2048;
/** The hostname every test-key pass answers with (Cloudflare's testing page). */
const TEST_HOSTNAME = "example.com";

const TEST_SITEKEY = /^[123]x0{20}[A-F]{2}$/;
const TEST_SECRET = /^[123]x0{31}AA$/;

/** Whether a sitekey or secret is one of Cloudflare's public test keys. */
export function isTestKey(key: string): boolean {
  return TEST_SITEKEY.test(key) || TEST_SECRET.test(key);
}

/** How this environment checks an answer: strictly against its host and the chat's action, or as the test pair. */
export type TurnstileCheck = { readonly kind: "strict"; readonly hostname: string } | { readonly kind: "test-pair" };

/** The session request's token, or null: a JSON object holding exactly `turnstile`, 1 to 2,048 characters. */
export function sessionTokenOf(body: unknown): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "turnstile") return null;
  const t = (body as Record<string, unknown>)["turnstile"];
  return typeof t === "string" && t.length >= 1 && t.length <= TURNSTILE_TOKEN_MAX ? t : null;
}

/** Whether a siteverify answer (parsed JSON, any shape) is a pass for this check. Anything unexpected is a fail. */
export function turnstilePassed(answer: unknown, check: TurnstileCheck): boolean {
  if (answer === null || typeof answer !== "object") return false;
  const a = answer as Record<string, unknown>;
  if (a["success"] !== true) return false;
  if (check.kind === "test-pair") return a["hostname"] === TEST_HOSTNAME && (a["action"] === undefined || a["action"] === "");
  return a["hostname"] === check.hostname && a["action"] === CHAT_TURNSTILE_ACTION;
}
