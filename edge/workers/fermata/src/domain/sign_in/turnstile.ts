// Turnstile on the sign-in form (FER-0003 PR 3, D-267). Pure: which token a
// form carries, which keys are Cloudflare's public test keys, and whether a
// siteverify answer is a pass. Production checks the hostname and the
// action strictly. Staging uses Cloudflare's test pair (so CI's live
// sign-in can pass) and accepts only the test answer: `example.com`, no
// action. A test key is refused outside staging and local, a real key on
// staging (config.ts), so the two checks never meet the wrong keys.

/** The action the sign-in widget sends, and production checks. */
export const TURNSTILE_ACTION = "sign-in";
/** The action the Grants page's sign-in widget sends (D-325 amends D-267). */
export const TURNSTILE_GRANTS_ACTION = "grants";
/** siteverify's longest token (Cloudflare's server-side validation). */
export const TURNSTILE_TOKEN_MAX = 2048;
/** The form field the widget fills. */
export const TURNSTILE_FIELD = "cf-turnstile-response";
/** The hostname every test-key pass answers with (Cloudflare's testing page). */
const TEST_HOSTNAME = "example.com";

const TEST_SITEKEY = /^[123]x0{20}[A-F]{2}$/;
const TEST_SECRET = /^[123]x0{31}AA$/;

/** Whether a sitekey or secret is one of Cloudflare's public test keys. */
export function isTestKey(key: string): boolean {
  return TEST_SITEKEY.test(key) || TEST_SECRET.test(key);
}

/** How this environment checks an answer: strictly against its host, or as the test pair (staging, local). */
/** strict checks the action too: the sign-in form's unless `action` names another form's (the Grants page, D-325). */
export type TurnstileCheck = { readonly kind: "strict"; readonly hostname: string; readonly action?: string } | { readonly kind: "test-pair" };

/** The form's Turnstile token, or null: exactly one, 1 to 2,048 characters, so nothing else reaches siteverify. */
export function turnstileTokenOf(form: URLSearchParams): string | null {
  const values = form.getAll(TURNSTILE_FIELD);
  const t = values.length === 1 ? (values[0] ?? "") : "";
  return t.length >= 1 && t.length <= TURNSTILE_TOKEN_MAX ? t : null;
}

/** Whether a siteverify answer (parsed JSON, any shape) is a pass for this check. Anything unexpected is a fail. */
export function turnstilePassed(answer: unknown, check: TurnstileCheck): boolean {
  if (answer === null || typeof answer !== "object") return false;
  const a = answer as Record<string, unknown>;
  if (a["success"] !== true) return false;
  if (check.kind === "test-pair") return a["hostname"] === TEST_HOSTNAME && (a["action"] === undefined || a["action"] === "");
  return a["hostname"] === check.hostname && a["action"] === (check.action ?? TURNSTILE_ACTION);
}
