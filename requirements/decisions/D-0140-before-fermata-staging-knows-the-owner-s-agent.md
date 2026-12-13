---
group: "2026-12-07 Gap review"
---

### D-140 Before Fermata, staging knows the Owner's agent by its Access service token [PROPOSED 2026-12-07; amends D-18 as amended by D-46; needed by MOT-0001's intent]
MOT-0001's intent is that the Owner connects his own agent to Echo on staging, but CAD-0002's only TokenAuthority is the test one and Fermata (FER-0004, CAD-0003) comes much later. Staging already sits behind Cloudflare Access (D-46, INFRA-0005), and Access already knows who is calling, so staging uses that until Fermata exists:
- **Staging only.** Cadence on staging uses an **Access TokenAuthority**: it verifies the `Cf-Access-Jwt-Assertion` JWT (signature against the Access team's published keys, the staging Access application's audience tag, expiry) and maps the identity in it to a Subject and Scopes from environment config: the Owner's service token's client id to the Owner's SubjectId with the Scopes config names, and CI's service token (OPS-0003's live checks) to a synthetic test Subject with the Public scope. Any other identity is refused, even one Access let in.
- **How an agent connects.** The Owner's MCP client sends the Access service token's `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers, which Claude Code and most developer clients support. Clients that can't send custom headers wait for Fermata.
- **Never in production.** A production build can't include the Access TokenAuthority (the build fails, as CAD-0002 does for the test one), and the production deploy refuses a config that names it.
- **Retired by Fermata.** When CAD-0003 lands, staging uses Fermata like production does, still behind Access, and the Access TokenAuthority is deleted in that story.
- Identities and Scopes are config, never in the repo (D-104).
*Why:* the Echo milestone shouldn't wait for the whole Fermata epic, and Access is already the gate for staging, so this adds no new trust boundary: a caller still needs an Access credential, and Cadence still decides Scopes itself.
*Alternatives:* wait for Fermata (delays Echo on staging by most of the FER epic); a static bearer token in a staging secret (a second credential to manage, and less audited than Access's).
