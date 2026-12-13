---
group: ""
---

### D-08 D-07 is implemented as standard MCP OAuth, with Fermata as the authorization server [PROPOSED 2026-12-06]
Amends nothing; refines D-07. Fermata is an OAuth 2.1 authorization server built on `@cloudflare/workers-oauth-provider` 1.x (`OAuthAuthorizationServer`). Its `/authorize` page is the D-07 flow: Turnstile, email, Sign-in link, consent screen listing the Scopes, then `completeAuthorization()`. Cadence is the resource server (`OAuthResourceServer`), checks each token with Fermata over a service binding, and accepts only tokens whose audience is Cadence's own URL. Client ID Metadata Documents are on; Dynamic Client Registration is on for older clients.
The library owns the protocol (PKCE, discovery, client registration, token endpoint, audience binding). The Rust core `fermata_core` owns the policy: which Scopes a Subject may be granted, Grant lifetime, Sign-in link expiry and single use, revocation and last-used.
*Why:* the MCP authorization spec (2026-07-28) has HTTP servers use OAuth 2.1 with protected resource metadata, and Claude, ChatGPT and other clients run that flow themselves. A token a Visitor copies and pastes would shut those clients out and would mean writing our own token security. Cloudflare's library implements exactly this split (auth server and MCP servers as separate Workers over a service binding).
*Alternatives:* our own bearer-token format (rejected: clients can't obtain it, and hand-rolled token security is where bugs live); a hosted identity provider such as Stytch or Descope (rejected: it hides the part this project exists to show, and a vendor would hold Visitors' emails).
*Consequence:* Fermata owns issuance as well as revocation; the glossary says so.
