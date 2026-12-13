---
group: "2026-12-12 Owner TOTP (FER-0007)"
---

### D-330 Each environment's Owner TOTP secret reaches Fermata through the deploy's secrets file [PROPOSED 2026-12-12; written by FER-0007; applies D-34, D-36, D-06; closes FU-270's Owner half]
- The bootstrap makes staging's own Owner TOTP secret, as it already does production's, shown once and enrolled as a second authenticator entry. `--rotate` is per environment (`owner-totp`, `owner-totp-staging`), so rotating staging never voids production's authenticator or backup codes.
- Each environment's `POLYPHONY_OWNER_TOTP_SECRET` reaches Fermata as `OWNER_TOTP_SECRET`, uploaded with the Worker's code through the deploy's secrets file, so no version runs without it.
- Fermata decodes it once at startup. Absent, malformed or under 128 bits (RFC 4226 R6) counts as absent, and Fermata refuses Private scopes exactly as before: it fails closed.
*Why:* D-36 gives each environment its own secret, and the flow must be tried on staging before production.
*Alternatives:* staging shares production's secret (breaks D-36's isolation); no staging TOTP (the Owner flow is first exercised in production).
