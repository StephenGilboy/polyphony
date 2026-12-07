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
| OQ-07 | Which private Motif comes first? | Not decided; Arpeggio's Board Tools (D-72) are the first Private scope either way. | None yet |
| OQ-08 | Can Polyphony's Workers own their paths on `stephengilboy.com` while the rest of the host is served by something else, given Cloudflare's precedence between Custom Domains and routes? | Yes, with Polyphony's Workers on path routes more specific than whatever serves the rest. If not, fall back to `mcp.stephengilboy.com` for Cadence and Fermata. | INFRA-0001 |
| OQ-09 | What does Fermata keep about a Visitor, for how long, and what does a privacy note say? | **Closed: D-39.** | none |
| OQ-10 | What may Tonic say? Where does its material come from? | **Answered by D-50 and D-51 (Stephen, 2026-12-06); mechanics proposed in D-48 and D-49.** Closes when Stephen accepts D-48. | TON-0001 |
| OQ-11 | License. | Dual MIT / Apache-2.0, the Rust convention. | PLAT-0001 |
| OQ-12 | Target date for the first public launch (Tonic live). | None. Thorough over fast. | None |
| OQ-13 | Where should Polyphony's repo live? | **Closed: D-23**, `StephenGilboy/polyphony`. | none |
| OQ-14 | Do Cloudflare Access and Polyphony's own OAuth discovery coexist on staging (Access sits in front of `/.well-known/*` and `/mcp`, and may answer 401s itself)? | Yes: Access admits the service token or Stephen first, then every request reaches the Workers unchanged; INFRA-0005 proves it with a real MCP client. If not, a Service Auth policy on the metadata paths; never Bypass. | INFRA-0005 |
| OQ-15 | Should Tonic list Stephen's public GitHub repositories automatically? | **Closed: D-50.** Public repositories are a public source; TON-0006 adds the feed after launch, keeping only repositories the Profile document names. | none |
| OQ-16 | Where should Antiphon tell Stephen about a Message: email, a push to his phone, a chat app, SMS? | Email through Cloudflare Email Service, with a binding that can reach only his address; Urgent and High at once, Normal in a daily Digest, Low in the inbox only (D-94). | ANT-0005 |
| OQ-17 | May chat visitors, who give no email, send a Message? | Yes, only by clicking a send card after a fresh Turnstile check, marked unverified and capped at Normal Priority (D-97). | ANT-0003 and FU-091 (default stands) |
| OQ-18 | Does a visitor get anything back beyond the acknowledgement? | A fixed acknowledgement with a reference, and `antiphon.my_messages` showing received, read or handled. Stephen replies himself, to whatever contact the visitor chose to share; Antiphon never sends to visitors (D-95). | ANT-0003 (default stands) |
| OQ-19 | Which Categories and Priorities matter to Stephen, and what should be Urgent? | Synthetic example set in the repo; his real vocabulary is set through the Owner's Tools in production and never committed (D-98). Urgent only for Known senders; High only for Known or Recognised senders, so a first-time sender is at most Normal (daily Digest) unless he raises that cap in config (D-93). | ANT-0006 (content only; nothing waits on it) |

Mapping to the original architecture sketch: its seven open questions are OQ-01, OQ-02, OQ-03 (with D-10 for scope names), D-04 (claim signing), OQ-04, OQ-05 and OQ-07.
