---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-267 Staging's Turnstile uses Cloudflare's test pair; production checks strictly; the sign-in form's pages let Turnstile in [PROPOSED 2026-12-11; written by FER-0003; applies D-46 (staging behind Access) to the sign-in form; amends D-86's CSP line and D-261's SRI rule for the pages that carry the sign-in form]
- Production's siteverify pass is `success: true` with `hostname` equal to Fermata's host and `action` equal to `sign-in`. Anything else, a non-2xx answer, a redirect or a 10-second timeout is a failed check (fail closed). A missing token, more than one, or one over 2,048 characters never reaches siteverify.
- Staging and local use Cloudflare's public test pair, so CI's live sign-in can pass (FU-463, FU-472). Their check accepts only the documented test answer: `success: true`, hostname `example.com`, no action.
- Production refuses to start holding a test sitekey or secret. The form itself (read when it is used, like the page settings) refuses a test key in production and a real key on staging or local, answering 503, so neither check ever meets the other's keys. A problem names the setting, never its value.
- Each siteverify call carries an `idempotency_key` and the client IP as `remoteip`.
- **The pages that carry the sign-in form** (`/oauth/authorize`'s form, and the start-again form on the used and expired link pages in the browser that asked) send the page CSP with exactly two changes: `https://challenges.cloudflare.com` added to `script-src`, and `frame-src https://challenges.cloudflare.com`. Trusted Types stay on (`require-trusted-types-for 'script'; trusted-types 'none'`); Turnstile was checked in Chromium under them. Every other page keeps the plain CSP.
- **Turnstile's script is the one script without SRI** (D-261): Cloudflare serves `api.js` unversioned and asks that it not be pinned or proxied, so a hash would break on its next release. It loads only on those pages, from that one origin.
*Why:* a test pair answers the same for every site, so it can't prove hostname or action; staging sits behind Access, so accepting it there opens nothing to the internet, and a production key never meets the lenient check.
*Alternatives:* a real widget on staging (no live sign-in replay in CI, which Stephen's capture-store choice relies on); one strict check everywhere (CI could never sign in).
