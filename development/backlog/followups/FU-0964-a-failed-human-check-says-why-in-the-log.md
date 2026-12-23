---
id: FU-964
picked_up_by: "Overture backlog"
status: "open"
---

FU-893 (2026-12-23): production's chat refused every visitor, and the log couldn't say why. `startSession` (`edge/workers/overture/src/shell/chat/session.ts`) answers `refused("human")` with no `problem` for four different failures: the token's shape is wrong, siteverify couldn't be asked (a timeout, a network error, a non-2xx), siteverify answered but `turnstilePassed` said no, and the token was already used. So a wrong action, which refuses everyone, looks the same as one bot. A check that fails in the browser never reaches the service: the visitor sees the same words, and there is no log line at all.

Give each its own fixed code word in the log, and split siteverify's own no from a wrong hostname and a wrong action, because those two mean our config is wrong. `Verify` returns a boolean today, so it needs to say which. The visitor's answer stays the same for all of them. Never log the token, the address, or siteverify's answer. FU-754 (one shared Turnstile check) touches the same function in Fermata, so do them together if both are open.

Done when a test shows each failure logging its own code word and the same answer, and nothing from the token or siteverify's answer in the log.
