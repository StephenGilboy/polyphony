---
group: "2026-12-12 Owner TOTP (FER-0007)"
---

### D-330 Each environment's Owner TOTP secret reaches Fermata through the deploy's secrets file [PROPOSED 2026-12-12; written by FER-0007; applies D-34, D-36, D-06; closes FU-270's Owner half]
- The bootstrap makes staging's own Owner TOTP secret, as it already does production's, shown once and enrolled as a second authenticator entry. `--rotate` is per environment (`owner-totp`, `owner-totp-staging`), so rotating staging never voids production's authenticator or backup codes.
- Each environment's `POLYPHONY_OWNER_TOTP_SECRET` reaches Fermata as `OWNER_TOTP_SECRET`, uploaded with the Worker's code through the deploy's secrets file, so no version runs without it.
- Fermata decodes it once at startup. Absent, malformed or under 128 bits (RFC 4226 R6) counts as absent, and Fermata refuses Private scopes exactly as before: it fails closed.
*Why:* D-36 gives each environment its own secret, and the flow must be tried on staging before production.
*Alternatives:* staging shares production's secret (breaks D-36's isolation); no staging TOTP (the Owner flow is first exercised in production).
*Changed in FER-0007 PR 5 (2026-12-13, the Owner's card: keep the derived secret):* staging already has its own TOTP secret, derived from its state passphrase (D-170), which the live checks compute codes from. Staging's `OWNER_TOTP_SECRET` is that derived secret, not a second one from the bootstrap, so the live checks can drive Owner sign-in on staging. A new secret kind, `owner-totp`, puts staging's derived secret and production's bootstrap secret; it is the only kind an `OWNER_TOTP_SECRET` row may have. Staging's state rotation refuses while the row exists, until FU-605 teaches it to rewrite the secret. The bootstrap is unchanged; `--rotate owner-totp` stays production's. *Changed in FER-0007 PR 6a:* a rotated `owner-totp` value reaches Fermata on the next deploy through the Worker's source fingerprint (FU-703).
