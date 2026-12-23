# Open questions

Each question has a default the plan follows until it's answered, and the stories it blocks. When one is answered it becomes a decision in `decisions.md` and is marked closed here with the D number.

| Id | Question | Default until answered | Blocks |
| --- | --- | --- | --- |
| OQ-01 | How does Overture's browser chat reach the Tools? Must a chat Visitor verify an email first? | **Answered by D-82 (proposed 2026-12-06):** through Cadence's `PublicChat` entrypoint, fixed to the Public scope; no email, Turnstile per session (D-83). Closes when Stephen accepts D-82. | none (D-82 is followed) |
| OQ-02 | Which models go in the chat dropdown, and can non-Workers-AI models actually be called or only shown? | **Closed: D-85** (Stephen, 2026-12-06): two to four Workers AI models are selectable; other providers are shown, disabled. | none |
| OQ-03 | How long does a Grant last? | **Owner: D-358** (Stephen, 2026-12-14): seven days. Visitors: 30 days, working value. Access tokens 1 hour; Sign-in links 15 minutes, single use. | FER-0001 |
| OQ-04 | Which service sends the Sign-in link? | Cloudflare Email Service (Email Sending, public beta, Workers binding, needs Workers Paid). Send from `access@stephengilboy.com`; restrict the binding with `allowed_sender_addresses`. | FER-0003 |
| OQ-05 | Where are rate limits enforced, and on what keys? | Fermata limits link requests per email and per IP; Cadence limits calls per Grant; both with the Workers Rate Limiting binding; numbers in config outside the repo (D-06). | FER-0003, CAD-0004 |
| OQ-06 | How do private Motif repos get a pinned Counterpoint? | **Closed: D-405** (PROPOSED 2026-12-23): inside `@polyphony/motif-kit`, a tarball on this repository's GitHub release `motif-kit-v<version>`. No registry until there is a second author (FU-897). | none |
| OQ-07 | Which private Motif comes first? | Not decided; Arpeggio's Board Tools (D-72) are the first Private scope either way. | None yet |
| OQ-08 | Can Polyphony's Workers own their paths on `stephengilboy.com` while the rest of the host is served by something else, given Cloudflare's precedence between Custom Domains and routes? | **Closed: D-44** (INFRA-0001's run, 2026-12-07). Yes: prefix routes, each Worker refusing paths it doesn't own; no `mcp.` fallback. | none |
| OQ-09 | What does Fermata keep about a Visitor, for how long, and what does a privacy note say? | **Closed: D-39.** | none |
| OQ-10 | What may Tonic say? Where does its material come from? | **Answered by D-50 and D-51 (Stephen, 2026-12-06); mechanics proposed in D-48 and D-49.** Closes when Stephen accepts D-48. | TON-0001 |
| OQ-11 | License. | **Closed: D-130** (Stephen, 2026-12-07): PolyForm Noncommercial 1.0.0 for code, CC BY-NC-SA 4.0 for content, commercial licences by his approval. | none |
| OQ-12 | Target date for the first public launch (Tonic live). | None. Thorough over fast. | None |
| OQ-13 | Where should Polyphony's repo live? | **Closed: D-23**, `StephenGilboy/polyphony`. | none |
| OQ-14 | Do Cloudflare Access and Polyphony's own OAuth discovery coexist on staging (Access sits in front of `/.well-known/*` and `/mcp`, and may answer 401s itself)? | Yes: Access admits the service token or Stephen first, then every request reaches the Workers unchanged; INFRA-0005 proves it with a real MCP client. If not, a Service Auth policy on the metadata paths; never Bypass. | INFRA-0005 |
| OQ-15 | Should Tonic list Stephen's public GitHub repositories automatically? | **Closed: D-50.** Public repositories are a public source; TON-0006 adds the feed after launch, keeping only repositories the Profile document names. | none |
| OQ-16 | Where should Antiphon tell Stephen about a Message: email, a push to his phone, a chat app, SMS? | **Closed: D-94**, email (Stephen, 2026-12-07). | none |
| OQ-17 | May chat visitors, who give no email, send a Message? | **Closed: D-97**, yes through the send card, capped at Normal (Stephen, 2026-12-07). | none |
| OQ-18 | Does a visitor get anything back beyond the acknowledgement? | **Closed: D-95**, Stephen replies by hand; Antiphon never sends to visitors (2026-12-07). | none |
| OQ-19 | Which Categories and Priorities matter to Stephen, and what should be Urgent? | Synthetic example set in the repo; his real vocabulary is set through the Owner's Tools in production and never committed (D-98). Urgent only for Known senders; High only for Known or Recognised senders, so a first-time sender is at most Normal (daily Digest) unless he raises that cap in config (D-93; Stephen kept Normal, 2026-12-07). His real Categories remain content he sets after launch. | ANT-0006 (content only; nothing waits on it) |
| OQ-20 | Can a Response ever be shown publicly under a Post? | **Closed: D-115** (Stephen, 2026-12-07): only when Stephen features it and its sender consented. | none |
| OQ-21 | Should Stephen's Posts and Notes also be posted automatically to other networks (publish here, syndicate elsewhere)? | No. Posts link out by hand; FU-174 if he wants it. | none |
| OQ-23 | Before a surface's first public launch, who does the one ten-minute pass with a screen reader and keyboard (D-125)? Stephen, or someone who uses assistive technology every day? | Stephen, on staging, with VoiceOver, following `development/review/accessibility.md`; any finding becomes a story or follow-up. Feedback through `/accessibility` after launch. | none (each surface's live story names the pass) |
| OQ-24 | Who is a web viewer: public only, public now and the Owner's own view next, or everyone signed in on the web (D-386, design board)? | **Closed: D-386** (Stephen, 2026-12-19): public now, the Owner's own view next (OVT-0013); visitors signed in on the web only if a Motif needs it (FU-798). | none |
| OQ-25 | Does every app the Owner connects wait for a code from his authenticator, or only an app that asks for a Private Scope (D-34)? Costs of the first: a code and an alert mail per app per week, one app at a time, and five wrong codes in an hour stop every new connection for the rest of it. | Only for a Private Scope, as D-34 says. | FER-0018 |

Mapping to the original architecture sketch: its seven open questions are OQ-01, OQ-02, OQ-03 (with D-10 for scope names), D-04 (claim signing), OQ-04, OQ-05 and OQ-07.
