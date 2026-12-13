---
id: FU-460
picked_up_by: "CAD-0003, with FER-0004's `development/live/fermata/`"
status: "open"
---

OPS-0003 (first slice): the token half of the live checks. Smoke with the pinned MCP SDK client (list Tools, call `echo.say`) using a token minted on staging through Fermata's normal flow (never a stored long-lived token), and the token replays over the network: no token gets 401 with the `resource_metadata` challenge, a token for another audience, an expired, a revoked and a tampered token each get 401, a wrong Scope gets D-196's answer. Carries FU-155 (re-prove OQ-14 through Access). Scenarios go in `development/live/<component>/`, discovered by the runner.
