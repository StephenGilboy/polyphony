---
id: FU-472
picked_up_by: "FER-0003 and CAD-0003"
status: "sign-in to token and the used-link replay done in FER-0003 PR 5 (`fermata.sign-in-replay`); `/mcp`, refresh, revoke and the rest with CAD-0003"
---

FER-0004 drift 5, with OPS-0003's FU-460: the live end-to-end check through Access. CI signs in through the real flow (Turnstile test keys, the allowlisted capture address), completes an authorization, calls `/mcp` with the token, refreshes, revokes, and replays the boundary security lines over the network (wrong audience, revoked, expired, replayed code).
