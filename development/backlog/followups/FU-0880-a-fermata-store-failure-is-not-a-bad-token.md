---
id: FU-880
picked_up_by: "A FER story"
status: "done: this PR"
---

Design review of the call path (2026-12-22): when Fermata's D1 read of a Grant's standing fails, or anything in `validateToken` throws, Fermata's `TokenAuthority` answers the same refusal as for a bad token (`edge/workers/fermata/src/shell/oauth/authority.ts`), and Cadence turns a refusal into 401 `invalid_token`. It fails closed, but D-291 wants a Fermata that can't answer to be 503, "never a 401 (the token may be fine)": a client told its token is bad may refresh it or ask the person to sign in again during a short storage fault.

Give "couldn't check" its own answer, which Cadence maps to 503 like a timeout, and keep refusing the call. Cadence already gives 503 for a shape it doesn't know, so either Worker may deploy first; check that when building. The security scenario "given the TokenAuthority's Audit read fails, then the token is refused (fail closed)" changes to say which answer it gets, and Cadence gains one for the 503. FER-0009's plan chose today's answer, so its reason is worth reading first.
