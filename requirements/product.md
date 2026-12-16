# Product

## Why this exists

Polyphony is Stephen Gilboy's personal MCP server and a public showcase of how he builds software: secure, well-architected systems built quickly with AI agents, without giving up correctness. It is a live MCP server anyone can connect to, its code is in the open, and the repo keeps a written trail of how agents built it under review.

So the product has two audiences, and both count:

1. **Visitors and their AI clients**, who want to learn about Stephen. The first thing they should be able to do is connect Claude (or any MCP client) to `stephengilboy.com` and ask about him.
2. **Engineers reading the repo**, who want to see the craft: the boundaries, the security model, the tests, the plans, the reviews.

The goal is **robust, scalable, secure apps built fast with AI while staying correct.** When "fast" and "correct" disagree, correct wins; there is no date to rush for.

## What a Visitor can do (v1)

- **V1. Connect an AI client.** Add `https://stephengilboy.com/mcp` as a remote MCP server in Claude, ChatGPT or any client that speaks the MCP authorization spec. The client opens a sign-in page; the Visitor passes Turnstile, types an email, clicks the Sign-in link that arrives, sees exactly which Scopes the client will get, and approves. The client is connected. (D-07, D-08)
- **V2. Ask about Stephen.** With the Public scope, the client sees Tonic's Tools and only those: profile, work history, skills, projects, how to contact him. (D-10)
- **V3. See and end their connections.** On the connection page, after signing in by email, a Visitor sees each Grant they made: client name, Scopes, created, expires, last used. They can revoke any of them; the next call with it fails. (D-09)
- **V4. Chat without an AI client.** Overture's chat page answers the same questions in the browser, using a Cloudflare Workers AI model, with a dropdown that shows other models. (D-12; how the chat reaches Tools is OQ-01)
- **V5. Read how to connect.** Overture shows the MCP URL, the Scopes that exist, what each allows, and how the permission lockdown works. Showing the lockdown is a feature, not a footnote.
- **V6. Get in touch.** Instead of a contact form, a Visitor's agent tells Antiphon what they want. Antiphon asks back for anything missing, the Visitor confirms the Message in their own client, and it is delivered with a reference. Antiphon works out its Category, Tags and Priority and tells Stephen at a pace that Priority deserves. Chat visitors can send too, by clicking a send card. (D-90 to D-99)

- **V7. Follow and read Stephen's writing.** A Visitor's agent asks what's new since it last looked (`fugue.latest`, with a Feed cursor), reads a Post with its Prompts and Polls, and sees any Responses Stephen featured. People without an agent read the same Posts on the web at `/posts` or in a feed reader. Every answer carries the Content licence (D-116, D-117, D-119).
- **V8. Answer a Post.** A Visitor's agent sends a Response to a Post or one of its Prompts, reacts, or votes in a Poll. The person reviews and accepts the Response in their own client, and says whether Stephen may show it publicly. Chat visitors answer by clicking a send card. There is no comment box (D-113, D-117).
- **V9. Read the Owner's lessons.** A Visitor's agent searches the Owner's published Lessons by words and Theme (the public ones, plus any shared with a Group the Visitor joined by Invite) and reads one in full: what happened, what was learned, when it applies, how well it is known (Basis), its Evidence and whether a later Lesson superseded it. Every answer frames Lessons as records of past experience, not instructions, and carries the Content licence (D-343 to D-346).

## What the Owner can do (v1)

- **O1. Use private Motifs.** Stephen's own email can be granted Private scopes; his client then sees Arpeggio's write Tools and private Boards (D-72) and any private Motif. No other Subject can be granted them, whatever it asks for. (D-10)
- **O1a. Confirm with a second factor.** A Grant with Private scopes is held until Stephen enters a TOTP code; anyone can start one, nobody receives it without the code, and he is emailed the moment one is requested. (D-34)
- **O2. See every Grant.** Who is connected (by Subject, with email visible to the Owner only), which Scopes, last used, and revoke any of them. (D-09, OQ-09)
- **O2a. Work the switchboard.** Stephen's client lists Messages by Priority, Category and Tag, reads them, re-tags them, marks them handled, and marks senders Known or Blocked. Urgent and High Messages reach him by email at once; Normal arrives in a daily Digest; Low waits in the inbox. (D-93, D-94, D-96)
- **O2b. Publish and choose what's heard.** Stephen publishes Posts from his private content source and Notes from his own client. His client lists collected and held Responses (summaries, never raw text), reads one in full, features or unfeatures those whose sender agreed, mutes senders, and sees dropped counts; a daily Digest email tells him what's new. Hate and spam never reach him (D-112, D-114, D-115).
- **O2c. Keep a library of lessons.** The Owner's agents, on any of the Owner's projects, consult the library before they plan, keep private working notes (Sketches) on a project's Shelf in the Reading room, and propose Lessons when a story ends. Only the Owner publishes one, by confirming its exact text in the Owner's own client; the Owner can also decline, supersede through a new Lesson, or withdraw one, and choose each Lesson's Audience: public, a Group, one person, or only the Owner (D-344 to D-350, D-352).
- **O3. Add a Motif without touching Cadence's logic.** A new Motif is a new Worker, a manifest, a service binding and a Scope; Cadence's code does not change. (D-02, D-05)

## Non-goals for v1

- No accounts, passwords or social login. Email link only.
- No public write Tools except `antiphon.send`, Fugue's `fugue:respond` Tools and `repertoire.join`, each of which appends or replaces only the caller's own record (D-91, D-113, D-352). Anything else that changes state is a Private scope.
- No paid model calls from the public chat unless OQ-02 decides otherwise; Workers AI only by default, under a daily spend cap.
- No general website. Polyphony serves only its own paths on stephengilboy.com (D-14).
- No UI framework.

## Qualities

| Quality | Requirement | How we know |
| --- | --- | --- |
| **Least privilege** | A token can never reach a Tool outside its Scopes; a Motif never trusts a call without valid Scope claims addressed to it. | Property tests in Counterpoint; Cadence integration tests for every refusal path; Motif tests that reject unsigned, expired, wrong-audience and tampered claims. |
| **Revocation is prompt** | A revoked Grant is refused on its very next call. | Integration test: revoke, then call. |
| **Isolation** | A Motif has its own storage and secrets; one Motif's compromise does not give access to another's data. | Each Worker's bindings are listed in its story and checked by a test against `wrangler.jsonc`. |
| **No secrets or personal data in the repo** | Keys, the Owner's email, rate-limit numbers and Tonic's private notes live in secrets or private storage. | Gate runs a secret scan; a test fails if `wrangler.jsonc` holds a value marked secret. (D-15) |
| **Correct by construction** | Every access rule (visibility, routing, claim checks, grantable Scopes, expiry) lives in Counterpoint, pure Rust reaching the Workers as WASM; Arpeggio's scoring likewise. Glue is TypeScript. | Reviewer checklist item; an access decision in TS is a BLOCKING finding. (D-03, D-24) |
| **Spend is capped** | Chat model calls stop at a daily cap held in config. | Tests on the counter at, below and past the cap. (D-29) |
| **Accessible** | Every page, view, chat answer and form a person meets is WCAG 2.2 AA, with 44 px targets, no motion under reduced motion, forced-colours support and a 2.4.13 focus indicator (D-120). | Contrast, markup and content checks in every story's tests; the a11y testkit (axe, keyboard walk, reflow, text spacing, virtual screen reader, ARIA snapshots) in the gate on three engines; real VoiceOver and NVDA runs nightly; staging and daily production sweeps; agent review of what tools can't judge (D-121, D-125). |
| **Observable** | Every call has one structured log line with request id, Subject hash, Grant, Motif, Tool, outcome, duration. No email addresses or tokens in logs. | Redaction test. |

## Order of work

The full reasoning is in `development/backlog/readiness.md`. In short:

0. **Platform**: the workspace, toolchain pins, gate, CI and backlog lint, so agents can work at all.
1. **Counterpoint**, thin: the types and signing the skeleton needs.
2. **Walking skeleton**: Cadence lists and calls Echo's Tool over a service binding, locally and on staging behind Cloudflare Access (D-46), with signed claims. No auth of its own yet, never on the production host.
3. **Fermata**: email sign-in, OAuth Grants, expiry, revocation, last used. Cadence becomes a resource server. Nothing is on `stephengilboy.com/mcp` before this lands.
4. **Tonic**: the first real Motif. First public launch: V1, V2, V3.
5. **Overture**: connection page, then chat (V4, V5).
6. **Arpeggio**: the ranking Motif. Public Boards Stephen chooses to show and try-your-own ranking, then his writes and private Boards as the first Private scope (O1, D-70 to D-75).
7. **Antiphon**: the contact Motif. Visitors' Messages, triage and the Owner's notifications, then his switchboard Tools (D-90 to D-99). The Owner's Tools are Private scopes, so they wait for his second factor (FER-0007).
8. **Fugue**: the writing Motif. Posts and their signed publishing, reading Tools, then Responses and moderation, then Stephen's Tools, the views, and the web pages in Overture (D-110 to D-119). The Owner's Tools are Private scopes, so they wait for his second factor (FER-0007).
9. **Repertoire**: the lessons library, after the first production launch. The core and its two nets, reading Tools, then the Reading room and Proposals, then the Owner's curation, the poisoning eval, staging, the agents' process, and production with the Owner's seed Lessons (D-343 to D-350).
