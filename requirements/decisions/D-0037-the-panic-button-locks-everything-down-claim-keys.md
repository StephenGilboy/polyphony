---
group: "2026-12-06 hardening"
---

### D-37 The panic button locks everything down; claim keys rotate routinely [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
*Panic:* one Owner action, confirmed with a TOTP or backup code, sets **Lockdown**: every Grant is revoked (Visitors' and the Owner's), Cadence refuses every call with 503, and Fermata issues nothing. Lockdown is a flag in a Durable Object both Workers read on each request. It is cleared only by the Owner with a fresh code, after which people reconnect. Stephen can also set or clear it from the command line (`wrangler`) if the web path is unusable. Entering and leaving Lockdown alerts the Owner and is audited.
*Rotation:* Cadence's claim signing key rotates every 90 days and at once after any Lockdown. A script generates a new Ed25519 pair, adds the new public key to every Motif's verifying set first, then switches Cadence's secret to the new key and key id, then removes the old public key after the claim lifetime has passed. The script prints only key ids and runs only on Stephen's machine; the private key goes straight into `wrangler secret put`.
*Why:* if a token or key may be loose, the safest first move must be one action that works even when the attacker holds an Owner token, because it needs the second factor rather than a token.
