// The email sign-in's form (FER-0003 PR 3, D-266, D-267, D-268). GET shows
// the sign-in form with Turnstile. POST, same origin only: the email must
// parse (Counterpoint), Turnstile must pass (siteverify, fail closed), then
// the grouped-IP limit (the Rate Limiting binding) and the per-email limit
// (the guarded insert) decide whether a link is made. Past either limit,
// or when storing fails, the answer is the same "check your inbox" page
// with the same status and the browser cookie, so the page never tells
// whether an address is known, limited or sent to.
//
// TODO(FER-0003): PR 4 sends the Sign-in mail for a link this makes (it is
// dropped here) and makes this the production seam (src/index.ts).
import { browserCookie, browserTokenOf, authQueryFits, sameOrigin } from "../../../domain/sign_in/links.ts";
import { pageHeaders } from "../../../domain/pages/headers.ts";
import { type SignInForm, renderCheckInbox, renderSignIn } from "../../../domain/pages/pages.ts";
import { readSignInConfig } from "../../../domain/sign_in/config.ts";
import { ipGroup } from "../../../domain/sign_in/limits.ts";
import { turnstileTokenOf } from "../../../domain/sign_in/turnstile.ts";
import { insertSignInLinkUnderLimit } from "../../storage/index.ts";
import { nowSeconds } from "../clock.ts";
import { type Pages, formOf, keyedHash, pagesFor } from "../link.ts";
import { logFermata, logFermataSettings } from "../log.ts";
import { refusedLocally, unavailableNow } from "../respond.ts";
import type { SignIn, SignInContext, SignInResult } from "./index.ts";
import { type Verify, siteverifyWith } from "./siteverify.ts";

/** The Rate Limiting binding's one method (developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). */
type RateLimit = { limit(options: { key: string }): Promise<{ success: boolean }> };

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

/** The email sign-in seam. Production's deps are the defaults; tests pass a fake siteverify. */
export function emailSignIn(deps: EmailSignInDeps = { verify: siteverifyWith((r) => fetch(r)), now: nowSeconds, random: random32 }): SignIn {
  return Object.freeze({
    async run(request: Request, _authRequest: unknown, _label: string, _preview: unknown, context: SignInContext): Promise<SignInResult> {
      const { env, db, fermata: f } = context;
      const url = new URL(request.url);
      const p = await pagesFor(env);
      const read = readSignInConfig(env, f.environment, new URL(f.issuer).hostname);
      const limiter = rateLimitOf(env);
      if (p === null) return answer(unavailableNow());
      if (!read.ok || limiter === null) {
        logFermataSettings("sign_in_unconfigured", read.ok ? ["SIGN_IN_IP_LIMIT"] : [...read.problems, ...(limiter === null ? ["SIGN_IN_IP_LIMIT"] : [])]);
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
        logFermata("sign_in_cross_site");
        return answer(new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }));
      }
      const body = new URLSearchParams((await formOf(request, MAX_FORM_BYTES)) ?? "");
      const emails = body.getAll("email");
      const typed = emails.length === 1 ? (emails[0] ?? "") : "";
      if (typed === "") return page(renderSignIn({ ...p.shell, form: form("", "email-missing") }), 400);
      const subject = typed.length <= 254 ? await f.subjectFor(typed) : null;
      if (subject === null || !subject.ok) return page(renderSignIn({ ...p.shell, form: form(typed, "email-invalid") }), 400);

      const ip = request.headers.get("cf-connecting-ip");
      const token = turnstileTokenOf(body);
      const passed = token !== null && (await deps.verify({ secret: config.secret, token, ip, idempotencyKey: crypto.randomUUID(), check: config.check }));
      if (!passed) {
        logFermata("sign_in_turnstile_failed");
        return page(renderSignIn({ ...p.shell, form: form(typed, "check-failed") }), 400);
      }

      // From here the answer is the same whatever happens: the same page, status and cookie.
      const browser = browserTokenOf(request.headers.get("cookie")) ?? deps.random();
      const done = page(renderCheckInbox({ ...p.shell, linkLifetime: f.lifetimes.sign_in_link }), 200, { "set-cookie": browserCookie(browser, f.lifetimes.sign_in_link) }, false);
      const underIpLimit = (await limiter.limit({ key: await keyedHash(p.key, `ip-group:${ipGroup(ip)}`) })).success;
      if (!underIpLimit) {
        logFermata("sign_in_ip_limited");
        return done;
      }
      const made = await mint(p, db, deps, { email: subject.value.normalised, authQuery, browser, window: config.limits.perEmail });
      if (made === "failed") logFermata("sign_in_store_failed");
      else if (made === "limited") logFermata("sign_in_email_limited");
      return done;
    },
  });
}

/** Makes a link under the per-email limit; its token goes to PR 4's mail. */
async function mint(
  p: Pages,
  db: SignInContext["db"],
  deps: EmailSignInDeps,
  m: { readonly email: string; readonly authQuery: string; readonly browser: string; readonly window: { readonly count: number; readonly windowSeconds: number } },
): Promise<"made" | "limited" | "failed"> {
  const now = deps.now();
  const token = deps.random();
  const stored = await insertSignInLinkUnderLimit(
    db,
    { tokenHash: await keyedHash(p.key, token), email: m.email, createdAt: now },
    { authQuery: m.authQuery, browserHash: await keyedHash(p.key, m.browser) },
    { count: m.window.count, since: Math.max(0, now - m.window.windowSeconds) },
  );
  if (!stored.ok) return "failed";
  return stored.value ? "made" : "limited";
}
