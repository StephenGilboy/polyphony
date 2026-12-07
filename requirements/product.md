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

## What the Owner can do (v1)

- **O1. Use private Motifs.** Stephen's own email can be granted Private scopes; his client then sees Arpeggio's write Tools and private Boards (D-72) and any private Motif. No other Subject can be granted them, whatever it asks for. (D-10)
- **O1a. Confirm with a second factor.** A Grant with Private scopes is held until Stephen enters a TOTP code; anyone can start one, nobody receives it without the code, and he is emailed the moment one is requested. (D-34)
- **O2. See every Grant.** Who is connected (by Subject, with email visible to the Owner only), which Scopes, last used, and revoke any of them. (D-09, OQ-09)
- **O2a. Work the switchboard.** Stephen's client lists Messages by Priority, Category and Tag, reads them, re-tags them, marks them handled, and marks senders Known or Blocked. Urgent and High Messages reach him by email at once; Normal arrives in a daily Digest; Low waits in the inbox. (D-93, D-94, D-96)
- **O3. Add a Motif without touching Cadence's logic.** A new Motif is a new Worker, a manifest, a service binding and a Scope; Cadence's code does not change. (D-02, D-05)

## Non-goals for v1

- No accounts, passwords or social login. Email link only.
- No public write Tools except `antiphon.send`, which appends one Message of the caller's own (D-91). Anything else that changes state is a Private scope.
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
| **Accessible** | Overture meets WCAG 2.2 AA. | axe in the e2e suite. |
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
