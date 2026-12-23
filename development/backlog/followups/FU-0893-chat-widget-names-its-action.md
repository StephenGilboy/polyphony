---
id: FU-893
picked_up_by: "Its own fix PR"
status: "done (fix PR: the chat's widget names the action production checks)"
---

Production's public chat refused every visitor at the human check ("We couldn't check you're human. Try again."; seen by the Owner in Chrome and Firefox, 2026-12-22, at 9f5cf4ba). `turnstilePassed` checks strictly that siteverify's answer has the action `chat`, but `chat.js` rendered the Turnstile widget with no `action`, so a visitor's real pass never matched.

No check saw it. The page's tests and the service's tests each passed alone, and nothing tied the two. Staging can't see it: Cloudflare's test pair always answers with no action, which is what staging's check expects (D-267). Production's live check posts only the dummy token, which is refused either way.

The fix names the action where the widget is rendered, and a test ties it to `CHAT_TURNSTILE_ACTION`. Done when merged and a real question on production's chat is answered.

Confirmed 2026-12-23 at d8ac9a8c: the Owner asked production's chat two questions with nothing changed in the browser, and both were answered from a lookup.
