---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-262 HSTS is the host operator's switch [PROPOSED 2026-12-09; written by OVT-0001; reconciles D-86 with D-44]
- Overture's site config has `HSTS`: `on` or `off`; missing means `on` (D-104's "some choices may default"). Any other value is a config refusal (503).
- When on, every response but the config-refusal 503 carries `Strict-Transport-Security: max-age=31536000`, never with `includeSubDomains` or `preload`. The 503 sends none, since the operator's choice is then unknown and HSTS is sticky.
- A later Worker that sends HSTS follows the same switch, never its own value.
*Why:* D-86 says to send HSTS; D-44 says "Always Use HTTPS and HSTS are host-wide, so they are the call of whoever runs the host, not Polyphony's (D-14)". HSTS from `/` covers the whole host for its max-age even without `includeSubDomains`, so someone deploying on a shared host must be able to turn it off.
*Alternatives:* never send it (leaves HSTS wholly to the zone, as D-44 reads); always send it (amends D-44 and binds every host Polyphony is deployed on).
