# FER: Fermata
The authorization server (D-08). Not yet broken into full stories; outline:
- FER-0001 policy in Counterpoint (CTR-0005): grantable_scopes(subject), Grant and Sign-in link lifetimes (OQ-03), SubjectId derivation (D-11). Pure, property-tested. Fermata itself is a TypeScript Worker (D-24).
- FER-0002 Storage: D1 tables for Subjects, last-used and the audit log; Grants stay in the OAuth library's store (D-26). Retention is FER-0010.
- FER-0003 Sign-in: /authorize page with Turnstile, email form, Sign-in link via Email Service (OQ-04), single-use check, rate limits (OQ-05), consent screen showing granted Scopes.
- FER-0004 OAuth wiring: OAuthAuthorizationServer with Client ID Metadata Documents and DCR, completeAuthorization with SubjectId and Scopes as props, validateToken RPC entrypoint, revocation hooks; Cadence's TokenAuthority (with CAD-0003).
- FER-0005 Grants view: list and revoke own Grants; Owner sees all (O2).
- FER-0007 Owner Grants held until a TOTP code confirms them; owner alerts (D-34). Written in full.
- FER-0008 Offline backup codes (D-36). Written in full.
- FER-0009 Panic button and Lockdown (D-37). Written in full.
- FER-0010 Visitor data retention and Forget me (D-39). Written in full.
- FER-0006 Security review story: a top-tier reviewer walks the MCP security-considerations list (audience, token passthrough, open redirect, mix-up, CIMD SSRF) against the code; findings become follow-ups.
- HUMAN: onboard stephengilboy.com in Email Sending, set secrets (including OWNER_TOTP_SECRET, added to the authenticator app at the same time), approve Workers Paid if not already on it.
