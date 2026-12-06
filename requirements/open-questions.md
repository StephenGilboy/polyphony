# Open questions

Each question has a default the plan follows until it's answered, and the stories it blocks. When one is answered it becomes a decision in `decisions.md` and is marked closed here with the D number.

| Id | Question | Default until answered | Blocks |
| --- | --- | --- | --- |
| OQ-01 | How does Overture's browser chat reach the Tools? Must a chat Visitor verify an email first? | Overture's backend is an MCP client of Cadence over a service binding, using its own service Grant limited to the Public scope. Chat Visitors pass Turnstile but don't give an email. Chat is rate-limited per visitor and capped by D-13. | OVT-0003 |
| OQ-02 | Which models go in the chat dropdown, and can non-Workers-AI models actually be called or only shown? | One Workers AI model selected by default; others shown but disabled with "connect your own client to use this model". No paid third-party calls. | OVT-0003 |
| OQ-03 | How long does a Grant last? | 30 days for Visitors; 30 days for the Owner, since each new Owner Grant needs a TOTP code and a shorter life limits a stolen refresh token (D-34). Access tokens 1 hour; Sign-in links 15 minutes, single use. | FER-0001 |
| OQ-04 | Which service sends the Sign-in link? | Cloudflare Email Service (Email Sending, public beta, Workers binding, needs Workers Paid). Send from `access@stephengilboy.com`; restrict the binding with `allowed_sender_addresses`. | FER-0003 |
| OQ-05 | Where are rate limits enforced, and on what keys? | Fermata limits link requests per email and per IP; Cadence limits calls per Grant; both with the Workers Rate Limiting binding; numbers in config outside the repo (D-06). | FER-0003, CAD-0004 |
| OQ-06 | How do private Motif repos get a pinned Counterpoint? | Rust: a git dependency on Polyphony at tag `counterpoint-vX.Y.Z`. TS: the `@polyphony/counterpoint` tarball attached to the same GitHub release. No registry publishing until there's a reason. | First private Motif |
| OQ-07 | Which private Motif comes first? | Not decided; Job Ranker's write Tools are the first Private scope either way. | None yet |
| OQ-08 | Can Polyphony's Workers own their paths on `stephengilboy.com` while the rest of the host is served by something else, given Cloudflare's precedence between Custom Domains and routes? | Yes, with Polyphony's Workers on path routes more specific than whatever serves the rest. If not, fall back to `mcp.stephengilboy.com` for Cadence and Fermata. | INFRA-0001 |
| OQ-09 | What does Fermata keep about a Visitor, for how long, and what does a privacy note say? | **Closed: D-39.** | none |
| OQ-10 | What may Tonic say? Where does its material come from? | **Proposed answer: D-48, D-49.** Stephen's own published Profile document, kept in a private content source and published by CI into Tonic's storage; Tonic serves it as data and generates nothing. Closes when Stephen accepts D-48. | TON-0001 |
| OQ-11 | License. | Dual MIT / Apache-2.0, the Rust convention. | PLAT-0001 |
| OQ-12 | Target date for the first public launch (Tonic live). | None. Thorough over fast. | None |
| OQ-13 | Where should Polyphony's repo live? | **Closed: D-23**, `StephenGilboy/polyphony`. | none |
| OQ-14 | Do Cloudflare Access and Polyphony's own OAuth discovery coexist on staging (Access sits in front of `/.well-known/*` and `/mcp`, and may answer 401s itself)? | Yes: Access admits the service token or Stephen first, then every request reaches the Workers unchanged; INFRA-0005 proves it with a real MCP client. If not, a Service Auth policy on the metadata paths; never Bypass. | INFRA-0005 |
| OQ-15 | Should Tonic list Stephen's public GitHub repositories automatically, beside the projects he writes himself? | No: projects come only from the Profile document until Stephen says yes. | TON-0006 |

Mapping to the original architecture sketch: its seven open questions are OQ-01, OQ-02, OQ-03 (with D-10 for scope names), D-04 (claim signing), OQ-04, OQ-05 and OQ-07.
