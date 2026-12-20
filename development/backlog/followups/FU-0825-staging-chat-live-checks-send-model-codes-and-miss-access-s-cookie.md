---
id: FU-825
picked_up_by: "Its own fix PR"
status: "done"
---

OVT-0007 PR 3 (2026-12-20): since #398 merged, every `deploy` run on `main` has failed `staging-live` on two of the chat's staging checks (first run 50644449787, 480d4c5), so no commit has reached `production-plan`. `overture.chat-tool-question` posted each model's code word (`glm-flash`) as the turn's `model`, but the Worker takes the Workers AI id the page sends (`callableModel` matches `m.id`), so every model answered 400 `model`; the fake staging accepted the code words, so the unit suite passed. The same wrong `model` let `overture.chat-refusals`' "system history" case pass on the model refusal rather than the history check. `overture.chat-session` asked that the replayed token's 403 set no cookie at all, but Access answers a service-token request with its own `CF_Authorization` cookie, so the check failed on Access's cookie, not the session's.

Fixed in its own PR: the checks send each callable model's id (and report its code word); the session checks look only for the `__Host-overture-chat` cookie, reading each Set-Cookie on its own (`http.mjs` `cookies()`, so Access's attributes can't stand in for the session cookie's); the fake staging takes only ids and adds Access's cookie to the chat's answers, and a new wrong case (a replay refused with a session cookie) must fail.
