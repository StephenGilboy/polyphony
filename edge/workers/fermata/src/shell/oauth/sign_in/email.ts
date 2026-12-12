// The email sign-in's form (FER-0003 PR 3, D-266, D-267, D-268). GET shows
// the sign-in form with Turnstile. POST, same origin only: the email must
// parse (Counterpoint), Turnstile must pass (siteverify, fail closed), then
// the grouped-IP limit (the Rate Limiting binding) and the per-email limit
// (the guarded insert) decide whether a link is made. Past either limit,
// or when storing fails, the answer is the same "check your inbox" page
// with the same status and the browser cookie, so the page never tells
// whether an address is known, limited or sent to.
//
// The Sign-in mail (PR 4, D-269): an email holding a control character is
// refused before anything is built; on staging an address off the
// allowlist gets nothing (D-46); a made link is mailed through the
// send_email binding SIGN_IN_MAIL in waitUntil, after the answer, so the
// answer, its status and its timing are the same whether the mail was
// allowed, limited, sent or failed. A failed send logs only its E_* code.
import { browserCookie, browserTokenOf, authQueryFits, sameOrigin } from "../../../domain/sign_in/links.ts";
import { pageHeaders } from "../../../domain/pages/headers.ts";
import { type SignInForm, renderCheckInbox, renderSignIn } from "../../../domain/pages/pages.ts";
import { readSignInConfig } from "../../../domain/sign_in/config.ts";
import { type SignInMail, hasControl, mayMail, readMailConfig, signInMail } from "../../../domain/sign_in/mail.ts";
import { ipGroup } from "../../../domain/sign_in/limits.ts";
import { turnstileTokenOf } from "../../../domain/sign_in/turnstile.ts";
import { insertSignInLinkUnderLimit } from "../../storage/index.ts";
import { nowSeconds } from "../clock.ts";
import { type Pages, formOf, keyedHash, pagesFor } from "../link.ts";
import { type FermataLog, logFermata, logFermataCode, logFermataSettings } from "../log.ts";
import { refusedLocally, unavailableNow } from "../respond.ts";
import type { SignIn, SignInContext, SignInResult, WaitUntil } from "./index.ts";
import { type Verify, siteverifyWith } from "./siteverify.ts";

/** The Rate Limiting binding's one method (developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). */
type RateLimit = { limit(options: { key: string }): Promise<{ success: boolean }> };
/** The send_email binding's one method this uses (developers.cloudflare.com/email-service/api/send-emails/workers-api/). */
type Mailer = { send(message: SignInMail): Promise<unknown> };

/** The form: an email (at most 254), a Turnstile token (at most 2,048) and their names, well under this. */
const MAX_FORM_BYTES = 4096;

export type EmailSignInDeps = { readonly verify: Verify; readonly now: () => number; readonly random: () => string };

function random32(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const answer = (response: Response): SignInResult => ({ kind: "Response", response });

function rateLimitOf(env: Readonly<Record<string, unknown>>): RateLimit | null {
  const b = env["SIGN_IN_IP_LIMIT"] as { limit?: unknown } | undefined;
  return b !== undefined && b !== null && typeof b.limit === "function" ? (b as RateLimit) : null;
}

function mailerOf(env: Readonly<Record<string, unknown>>): Mailer | null {
  const b = env["SIGN_IN_MAIL"] as { send?: unknown } | undefined;
  return b !== undefined && b !== null && typeof b.send === "function" ? (b as Mailer) : null;
}

/** Sends after the answer; a failure, thrown at once or later, logs only Email Service's error code. */
function sendLater(log: FermataLog, waitUntil: WaitUntil, mailer: Mailer, mail: SignInMail): void {
  waitUntil(
    Promise.resolve()
      .then(() => mailer.send(mail))
      .then(
        () => logFermata(log, "sign_in_mail_sent"),
        (e: unknown) => logFermataCode(log, "sign_in_mail_failed", (e as { code?: unknown } | null)?.code),
      ),
  );
}

/** The email sign-in seam. Production's deps are the defaults; tests pass a fake siteverify. */
export function emailSignIn(deps: EmailSignInDeps = { verify: siteverifyWith((r) => fetch(r)), now: nowSeconds, random: random32 }): SignIn {
  return Object.freeze({
    async run(request: Request, _authRequest: unknown, _label: string, _preview: unknown, context: SignInContext): Promise<SignInResult> {
      const { env, db, fermata: f, waitUntil } = context;
      const url = new URL(request.url);
      const p = await pagesFor(env);
      const read = readSignInConfig(env, f.environment, new URL(f.issuer).hostname);
      const limiter = rateLimitOf(env);
      const mail = readMailConfig(env, f.environment);
      const mailer = mailerOf(env);
      if (p === null) return answer(unavailableNow());
      if (!read.ok || limiter === null || !mail.ok || mailer === null) {
        logFermataSettings(f.log, "sign_in_unconfigured", [
          ...(read.ok ? [] : read.problems),
          ...(limiter === null ? ["SIGN_IN_IP_LIMIT"] : []),
          ...(mail.ok ? [] : mail.problems),
          ...(mailer === null ? ["SIGN_IN_MAIL"] : []),
        ]);
        return answer(unavailableNow());
      }
      const config = read.value;
      const authQuery = url.search.slice(1);
      if (!authQueryFits(authQuery)) return answer(refusedLocally());
      const form = (email: string, error?: SignInForm["error"]): SignInForm => ({
        action: `/oauth/authorize?${authQuery}`,
        email,
        linkLifetime: f.lifetimes.sign_in_link,
        privacyHref: p.config.privacyHref,
        turnstileSitekey: config.sitekey,
        ...(error === undefined ? {} : { error }),
      });
      // The form's pages carry Turnstile's CSP (D-267); the "check your inbox" page has no form, so it keeps the plain one.
      const page = (body: string, status: number, extra: Record<string, string> = {}, turnstile = true) =>
        answer(new Response(body, { status, headers: { ...pageHeaders(p.config.hsts, turnstile), ...extra } }));

      if (request.method === "GET") return page(renderSignIn({ ...p.shell, form: form("") }), 200);
      if (request.method !== "POST") return answer(new Response(null, { status: 405, headers: { allow: "GET, POST", "cache-control": "no-store" } }));
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(f.log, "sign_in_cross_site");
        return answer(new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }));
      }
      const body = new URLSearchParams((await formOf(request, MAX_FORM_BYTES)) ?? "");
      const emails = body.getAll("email");
      const typed = emails.length === 1 ? (emails[0] ?? "") : "";
      if (typed === "") return page(renderSignIn({ ...p.shell, form: form("", "email-missing") }), 400);
      // Security 7: a control character (CR, LF, NUL...) could inject a mail header; refused before anything is built, and not echoed.
      if (hasControl(typed)) return page(renderSignIn({ ...p.shell, form: form("", "email-invalid") }), 400);
      const subject = typed.length <= 254 ? await f.subjectFor(typed) : null;
      if (subject === null || !subject.ok) return page(renderSignIn({ ...p.shell, form: form(typed, "email-invalid") }), 400);

      const ip = request.headers.get("cf-connecting-ip");
      const token = turnstileTokenOf(body);
      const passed = token !== null && (await deps.verify({ secret: config.secret, token, ip, idempotencyKey: crypto.randomUUID(), check: config.check }));
      if (!passed) {
        logFermata(f.log, "sign_in_turnstile_failed");
        return page(renderSignIn({ ...p.shell, form: form(typed, "check-failed") }), 400);
      }

      // From here the answer is the same whatever happens: the same page, status and cookie.
      const browser = browserTokenOf(request.headers.get("cookie")) ?? deps.random();
      const done = page(renderCheckInbox({ ...p.shell, linkLifetime: f.lifetimes.sign_in_link }), 200, { "set-cookie": browserCookie(browser, f.lifetimes.sign_in_link) }, false);
      const underIpLimit = (await limiter.limit({ key: await keyedHash(p.key, `ip-group:${ipGroup(ip)}`) })).success;
      if (!underIpLimit) {
        logFermata(f.log, "sign_in_ip_limited");
        return done;
      }
      const email = subject.value.normalised;
      if (!mayMail(mail.value, email)) {
        // Staging's allowlist (D-46): nothing is made or sent, and the answer is the same.
        logFermata(f.log, "sign_in_not_allowlisted");
        return done;
      }
      const made = await mint(p, db, deps, { email, authQuery, browser, window: config.limits.perEmail });
      if (made === "failed") logFermata(f.log, "sign_in_store_failed");
      else if (made === "limited") logFermata(f.log, "sign_in_email_limited");
      else {
        const message = signInMail({ to: email, from: mail.value.sender, siteName: p.shell.siteName, link: `${new URL(f.issuer).origin}/oauth/link/${made.token}`, lifetimeSeconds: f.lifetimes.sign_in_link });
        if (message === null) logFermata(f.log, "sign_in_mail_refused");
        else sendLater(f.log, waitUntil, mailer, message);
      }
      return done;
    },
  });
}

/** Makes a link under the per-email limit; its token goes only into the mail. */
async function mint(
  p: Pages,
  db: SignInContext["db"],
  deps: EmailSignInDeps,
  m: { readonly email: string; readonly authQuery: string; readonly browser: string; readonly window: { readonly count: number; readonly windowSeconds: number } },
): Promise<{ readonly token: string } | "limited" | "failed"> {
  const now = deps.now();
  const token = deps.random();
  const stored = await insertSignInLinkUnderLimit(
    db,
    { tokenHash: await keyedHash(p.key, token), email: m.email, createdAt: now },
    { authQuery: m.authQuery, browserHash: await keyedHash(p.key, m.browser) },
    { count: m.window.count, since: Math.max(0, now - m.window.windowSeconds) },
  );
  if (!stored.ok) return "failed";
  return stored.value ? { token } : "limited";
}
