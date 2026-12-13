---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-291 Cadence authenticates through Fermata on every request [PROPOSED 2026-12-12; written by CAD-0003; retires D-140's Access TokenAuthority (D-140's own last bullet); applies D-24, D-30]
- Exactly one Bearer token, from the `Authorization` header (D-290). An absent or malformed one is refused before Fermata is asked.
- Cadence asks its own environment's Fermata, over the `FERMATA` service binding to Fermata's `TokenAuthority` entrypoint, on every request, with no cache. Nothing Fermata answers is trusted until it has the answer's shape (a SubjectId, a Grant id, a non-empty Scope string, an integer expiry).
- Fermata's refusal is the one 401 `invalid_token`. A Fermata that throws, doesn't answer within Cadence's bound, or answers ill-shaped gets 503 with no challenge: never a 401 (the token may be fine) and never a pass.
- Cadence re-runs Counterpoint's held-Scope check against this environment's Owner (`CADENCE_OWNER_SUBJECT_ID`); a refusal there is 401.
- Staging uses the same authority, behind Access. This retires D-140's Access TokenAuthority; the Access gate in front of staging stays, and never stands in for a token. CAD-0010 is withdrawn.
*Why:* Fermata is the only issuer of Polyphony's tokens (D-255), and a token is only as good as Fermata's current answer: revocation must take effect on the next call (D-34). Failing closed on an unanswering Fermata keeps an outage from looking like a bad token or from letting one through.
*Alternatives:* caching Fermata's answers for a short time (revocation lag); verifying tokens locally in Cadence (a second copy of the library's token store and its keys); keeping D-140's Access authority on staging (two ways in, and staging stops testing what production runs).
