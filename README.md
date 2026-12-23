# Polyphony

Stephen Gilboy's personal MCP server, source-available. Any AI client can connect to **[stephengilboy.com](https://stephengilboy.com)**, ask about Stephen and Stephen's work, and (with the right token) use the apps that sit behind it.

It is also a worked example: a small, secure, multi-service system on Cloudflare, planned in stories and built by coding agents under review gates, with a Rust core for every rule.

> **Status: live in production. 🎉** `https://stephengilboy.com/mcp` answers any MCP client as `stephen-gilboy`. Behind it are three Motifs: Tonic (the profile), Fugue (the blog) and Repertoire (the lessons library). No MCP client? Ask in the [chat](https://stephengilboy.com/chat). New to the repo? Start with `requirements/product.md`, then `requirements/decisions.md`.

## New since the launch

Production opened on Dec 17 with one Motif. It now has three, and a way to ask without installing anything.

- **A chat in the browser.** [stephengilboy.com/chat](https://stephengilboy.com/chat) answers from the same public Tools an MCP client sees. It can read only what is public, each model has a daily limit, and nothing you type is stored.
- **Fugue, the blog.** The Owner drafts, publishes and rolls back Posts through Fugue's own Tools, and any connected agent can read and search them. Readers can't answer a Post in production yet: sending an answer is built, moderating it isn't.
- **Repertoire, the lessons library.** Lessons from building this, for agents and people to read. It opened empty and fills as the Owner approves Lessons: nothing is published until the Owner has approved its exact text.
- **One Motif can fail alone.** Cadence keeps a registry of every Motif's health. When one stops answering, its Tools drop out of the list or fail fast, and the others carry on.
- **Tools can ask back.** A Tool can put a short form in front of the person, in an MCP client that shows forms, and finish only once they answer. Repertoire's approvals work this way.

**Next:** a home page the Owner writes as a Fugue Page, put together from live parts of the Motifs. The building blocks are in place; the page itself isn't finished or switched on yet.

**At the Dec 23 release:** 443 merged pull requests, 11 Rust crates, 9 Workers, and 240 numbered decisions (decided or proposed), each with its reason.

## We launched

On Dec 16 at about 23:20 UTC Stephen approved the launch run, with the release message **"Just Be Simple"**. Cadence, Fermata, Tonic and Overture went to production through the same pipeline that had deployed staging every day, and the MCP endpoint answered its first challenge on the first run. Its metadata and the legal pages took four fixes (#282 to #285) and two more approved runs: at about 04:25 UTC on Dec 17 the home page and legal pages were up and every production live check was green.

That is **eleven days from the first commit**: a planning set on Dec 6, a real MCP client getting "Polo" back from staging on Dec 12, and a public, locked-down MCP server on Dec 17.

**By Dec 17:** 265 merged pull requests, 8 Rust crates, 7 Workers, and 206 numbered decisions (decided or proposed), each with its reason.

### Try it

Add `https://stephengilboy.com/mcp` to your AI client as a remote MCP server (some call it a connector or integration). When it opens a sign-in page, enter your email address and follow the link you are sent; there is no password. Then ask it something, like "What projects has Stephen built?"

Nothing to install: open the [chat](https://stephengilboy.com/chat) and ask the same question there.

Your connection is a Grant: it carries only the Scopes you agreed to, it expires, and you can see and revoke it, with when it was last used, on the Grants page.

## Week one: from first commit to "Polo"

The first commit landed on Dec 6, 2026 (UTC): a planning set and nothing else. Six and a half days later, on Dec 12, Stephen connected a personal MCP client to staging, signed in by email, said "Marco" to Echo and got "Polo" back. Every step on the way went through a written plan, a plan review, tests first, a code review and the same gate in CI.

| Date (UTC) | Milestone | Pull requests |
| --- | --- | --- |
| Dec 6 | Planning set and the plan-first process, then the workspace, toolchain pins and the gate (`check.sh`) running in CI | #1, #2, #4 |
| Dec 6 | Counterpoint's first types: ids, Scopes and Tool manifests | #8 |
| Dec 6–7 | Tonic, Arpeggio, Antiphon, Fugue and Echo planned as epics and stories, and Overture, the site | #9, #12, #14, #21, #26, #27 |
| Dec 7 | Scope claims signed and verified with Ed25519 | #19 |
| Dec 7 | Licences chosen: PolyForm Noncommercial for code, CC BY-NC-SA for content | #30 |
| Dec 7 | Cloudflare infrastructure as code with OpenTofu, and staging behind Cloudflare Access | #20, #37 |
| Dec 7 | Counterpoint compiled to WASM for the Workers, and Echo, the "Hello, World!" Motif | #49, #52 |
| Dec 8 | The deploy pipeline: main to staging, live checks, approved promotion to production | #47 |
| Dec 8 | Counterpoint's access policy: Public and Private Scopes, the Owner and Subjects | #53 |
| Dec 9 | Tonic, the profile Motif: profile document, Worker and search | #73, #77, #79 |
| Dec 9 | Cadence's walking skeleton: the MCP endpoint calls Echo over a service binding | #75 |
| Dec 9 | Fermata's Worker, access rules and storage | #81, #83 |
| Dec 10 | Live checks: smoke and attacker scenarios against a deployed environment | #84 |
| Dec 10 | Fermata becomes the OAuth authorization server; Overture serves its first page | #85, #86 |
| Dec 10 | One merge lane, and pull requests check only what they affect | #90, #117 |
| Dec 11 | Sign-in: the pages, links that work only in the browser that asked, Turnstile and limits | #114, #121, #122, #130 |
| Dec 11–12 | Staging's state and Access secrets rotated by a repeatable job | #133, #134, #147 |
| Dec 12 | Cadence asks Fermata about every token; the sign-in replay runs live | #151, #152 |
| Dec 12 | **Echo works end to end on staging from a real MCP client**, after the sign-in fix in #155 | #153, #155 |

## Week two: locking it down and going live

The second week was about everything a public server needs before strangers can reach it: control over every token, an Owner account that a stolen email can't take over, a panic button, and an independent security review.

| Date (UTC) | Milestone | Pull requests |
| --- | --- | --- |
| Dec 12–13 | The Grants page: everyone sees and revokes their own Grants; the Owner sees all | #166, #168, #170, #172, #217, #223 |
| Dec 12–13 | Per-Grant rate limits, and when each Grant was last used | #169, #171, #177 |
| Dec 13 | The Owner's Grants are held until confirmed with a TOTP code, with alerts to the Owner | #176, #180, #184, #189, #192, #198, #199 |
| Dec 13 | Tonic runs behind Cadence on staging | #175, #188, #209 |
| Dec 13 | Privacy notice and terms of use, generated from what is actually deployed and kept | #187, #196, #200, #202 |
| Dec 13 | One file per decision and follow-up, with numbers claimed so parallel agents never clash | #193, #197, #205 |
| Dec 13–14 | The Owner edits the profile through Tonic's own Tools: draft, publish, roll back | #215, #216, #218, #221 |
| Dec 13–14 | Offline backup codes for the Owner, each use mailed at once | #220, #224, #225, #228, #229 |
| Dec 14 | Security audit fixes: a reused refresh token revokes its Grant, rate limits on the public OAuth endpoints | #231, #232 |
| Dec 14–15 | **Lockdown**, the panic button: one press revokes every Grant and stops all issuing | #235 to #242 |
| Dec 15 | Visitor data retention, and "Forget me" | #244, #253, #254, #257 |
| Dec 15 | Independent security review of the token path, and an attack pass on staging | #258, #262, #264, #266 |
| Dec 15 | Faster merges and checks: stacked PRs merge by content, and the gate checks only what a change affects | #247, #250, #251, #252 |
| Dec 16 | Production config, pre-flight checks and the launch runbook | #275, #281, #278, #279, #280 |
| Dec 16–17 | **Launch: "Just Be Simple"**, then the home page and legal pages on production | #282, #283, #284, #285 |

## Week three: more to talk to

With the server open, the third week added things worth connecting to, and made sure one of them failing can't take the rest down.

| Date (UTC) | Milestone | Pull requests |
| --- | --- | --- |
| Dec 17–18 | What the launch taught us, turned into rules: one job per agent session, staging checked against production, a dry run before every release | #288 to #291, #296 to #300 |
| Dec 18 | The Owner can replace the authenticator from the Grants page, starting from a TOTP or backup code | #317, #319, #325, #328, #329 |
| Dec 18 | Antiphon's rules compiled for the edge, and its Worker's intake and sending | #305, #308, #311, #313, #315, #316, #321, #324, #333 to #335 |
| Dec 19 | Fugue: Posts published by the Owner, and the sending side of readers' Responses, Reactions and Votes | #345, #346, #355, #357, #361, #368 |
| Dec 19 | Consent offers only the Scopes of Motifs that are live | #373 |
| Dec 18–20 | **The chat goes live**: public Tools only, two models, limits and a daily cap | #304, #309, #314, #320, #322, #326, #338, #370, #374, #376, #386, #387, #391, #398, #414 |
| Dec 20–21 | **Fugue goes live**, with Responses closed | #409, #420, #423, #433, #436 |
| Dec 20–21 | The Motif registry and circuit breaker | #400, #405, #416, #419, #425, #426 |
| Dec 21–22 | Tools can ask the person a question, through Cadence, in their own client | #427, #432, #449, #455 |
| Dec 20–22 | The parts for pages built from Motifs: Panels, Fugue Pages, the page read and the composer | #389, #394, #395, #444, #446, #450, #451, #458 to #460, #462, #465, #466, #468, #472 |
| Dec 17–22 | Repertoire: the Rust core, its Worker, and the Owner's import and approval, on staging | #268 to #274, #353, #359, #360, #362, #363, #369, #399, #404, #406, #410, #421, #428, #431, #435, #453, #456, #457 |
| Dec 22–23 | **Repertoire goes live**, with an empty library | #475, #480, #489 |

## How a call flows

```mermaid
flowchart TB
    client["AI client<br/>(any MCP client)"]
    browser["Your browser"]

    subgraph cf["Cloudflare: stephengilboy.com"]
        direction TB
        cadence["<b>Cadence</b><br/>the MCP gateway"]
        fermata["<b>Fermata</b><br/>sign-in, Grants, Lockdown"]
        overture["<b>Overture</b><br/>home page, chat, privacy, terms"]
        subgraph motifs["Motifs, with no public route"]
            live["Tonic, Fugue, Repertoire<br/>(live)"]
            more["Echo, Arpeggio, Antiphon<br/>(staging or not yet deployed)"]
        end
    end

    client -- "MCP + Bearer token" --> cadence
    browser -- "email sign-in, consent, Grants page" --> fermata
    browser --> overture
    overture -- "chat: public Tools only" --> cadence
    cadence -- "is this token good?" --> fermata
    cadence -- "signed scope claims" --> motifs
```

And what happens when your client asks about Stephen:

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant Client as AI client
    participant Fermata
    participant Cadence
    participant Tonic
    Client->>Cadence: connect to stephen-gilboy
    Cadence-->>Client: 401, sign in at Fermata
    You->>Fermata: email, Turnstile, link, consent
    Fermata-->>Client: token (scoped, expires, revocable)
    Client->>Cadence: tonic.projects "What has Stephen built?"
    Cadence->>Fermata: is this token good?
    Fermata-->>Cadence: yes, with these Scopes
    Cadence->>Tonic: call + Ed25519-signed scope claims
    Tonic->>Tonic: verify the claims, check the Tool's Scope
    Tonic-->>Cadence: answer from the published profile
    Cadence-->>Client: the answer
```

Every access decision (which Tools a token sees, where a call goes, what the claims say) is made in the Counterpoint Rust crate, compiled to WASM. TypeScript routes, stores and calls; it never decides who may do what. `development/architecture.md` has the full picture.

## Locked down from day one

Showing that a public MCP server can be open to anyone and still tightly controlled is a big part of the point. In production today:

- **Every token is a Grant you can see and revoke.** Scoped, short-lived, with its last use shown on the Grants page.
- **The Owner's Grants wait for a second factor.** A TOTP code releases them; offline backup codes cover a lost phone, and every use is mailed at once.
- **Lockdown is one press.** It cuts off every Grant, stops all new ones and makes Cadence refuse calls until the Owner clears it, from the Grants page or the terminal.
- **Motifs trust only signed claims.** No Motif has a public route; each checks Cadence's Ed25519 signature and the Tool's Scope itself.
- **Limits at every door.** Turnstile with per-address and per-email limits on sign-in, per-network limits on the OAuth endpoints and `/mcp`, and per-Grant limits on calls.
- **The chat gets no special access.** It calls the same public Tools through Cadence, behind Turnstile, session limits and a daily cap for each model.
- **A person approves every Lesson.** A Lesson goes public only when the Owner approves its exact text in a form, in their own client.
- **Visitors' data has an end date.** Retention runs on a schedule, and "Forget me" removes a visitor's records.

## What we learned

Building this fast with agents taught us a lot. Each lesson below is a headline and one line; the full stories will be written up separately.

- **Checks belong before the push.** CI is a slow test runner for agents, since every failed push is a round trip.
- **Small pull requests keep review honest.** Bigger stories become chains of small, mergeable slices.
- **Merge mechanics set the pace.** How PRs get merged mattered more than how fast agents wrote them.
- **Checks should match what exists.** Some of the checks we built ran well ahead of anything they could check.
- **A green replay isn't a working browser.** The tests passed while a real browser's sign-in was refused.
- **Cloud permissions are where the surprises live.** Several fixes in a row came down to one detail of how permissions are named.
- **Reviews need proof the author can't edit.** What a reviewer didn't check matters as much as what they did.
- **Rotating a secret is a feature, not a chore.** It became a repeatable job instead of a one-off.
- **A script a tired person runs needs to look different when it fails.** A refusal and a success looked the same at a glance.
- **Silence is not success.** More than one check passed by quietly not running.
- **A threat-model row is not a control.** Writing a defence down is not the same as building it.
- **Staging must run the same mix as production.** The launch faults hid in what staging didn't run.
- **Empty states are launch states.** "Nothing here yet" is a page someone has to build.
- **A long-lived agent thread pays for its whole history.** Where the tokens went surprised us.
- **A watchdog dies with what it watches.** It caught the stalls, and missed the runs that ended along with their machine.
- **A shortcut saves only when it applies.** The fast check was very fast, for a minority of runs.
- **Other people's mistakes are cheaper.** AI labs' published safety research is now on the reading list for security plans.

## The parts

| Name | What it is | Where it is |
| --- | --- | --- |
| **Cadence** | The gateway Worker. The only public MCP endpoint. Checks the token, shows only the tools in its scope, limits each Grant, and forwards each call to a Motif with signed scope claims. | **Live** |
| **Fermata** | The authorization server Worker. Signs people in by email link, issues Grants, expires and revokes them, records when each was last used, and holds the Owner's second factor and Lockdown. | **Live** |
| **Counterpoint** | The contract crate: tool manifests, scopes, scope claims and their signatures. Cadence and every Motif depend on it. | In Cadence, Fermata and every Motif |
| **Motif** | One app behind Cadence, as its own Worker with no public route. | |
| **Tonic** | The profile Motif: answers questions about Stephen from the profile Stephen publishes, and lets the Owner draft, publish and roll it back through its own Tools. | **Live** |
| **Overture** | The site on stephengilboy.com: the home page, privacy notice and terms. The chat page answers from the public Tools. A connection page is still to come. | **Live** |
| **Echo** | The "Hello, World!" Motif: "Marco" gets "Polo", and `echo.hello` says hello. The template every Motif starts from. | Staging only, by design |
| **Arpeggio** | The ranking Motif: ranks options against a weighted rubric with must-haves, and says why. | Rust core built |
| **Antiphon** | The contact Motif: a switchboard instead of a contact form. Takes a visitor's message, asks back for what's missing, triages it and tells Stephen at the pace it deserves. | Intake and sending built, held from deploy |
| **Fugue** | The writing Motif: Stephen's posts and notes, for visitors' agents to follow and answer. Any connected agent can read them; answering will happen through an agent too. The plan for answers: hate and spam are dropped without a word, constructive ones are collected, and only the ones Stephen features, with their sender's consent, are ever public. | **Live** for reading and the Owner's publishing. Responses are closed until moderation is built |
| **Repertoire** | The lessons library Motif: the lessons from building this, for agents and people to read. Lessons are found by searching for words, narrowed by Theme if you like, and only the Owner publishes one, by approving its exact text. | **Live** |

The words are defined in `GLOSSARY.md`; use them in code. Which Workers deploy where is in `development/scripts/deploy/`.

## How it's built

- **Rust for the rules, TypeScript on Cloudflare.** Pure Rust crates with no IO hold every rule; Workers do routing, storage and provider calls.
- **Stories, plans and reviews.** Each story gets a written plan, a plan review, tests first, then a code review (`AGENTS.md`). Big stories ship as chains of small PRs.
- **Decisions are numbered and never erased.** One file per decision under `requirements/decisions/`, indexed in `requirements/decisions.md`; a change is a new entry.
- **One gate, sized to the change.** `development/scripts/check.sh` runs the same checks locally and in CI. Agents run what their change affects before they push; main runs a full check nightly and before every production deploy.
- **No manual steps where a script can do it.** Infrastructure is OpenTofu, deploys run from CI, staging sits behind Cloudflare Access, and production waits for the Owner's approval of a plan it can't change after the Owner has read it.

## Run your own

Polyphony is meant to be deployed by anyone, as their own (D-104): whoever deploys it is its Owner, and nothing of the upstream Owner's (host, zone, name, email or account) is in the code or config you deploy. Hosts and your identity are deploy config, your content comes from your own sources, and the repo holds only synthetic samples. `development/self-hosting.md` lists every value, secret, content source and sample you fill in, and where each one lives. The licences (D-130) cover non-commercial use: `LICENSE` for the code, `LICENSE-CONTENT` for the content.

## Where things are

- `requirements/`: what we're building and why (`product.md`), decisions (`decisions.md` and `decisions/`), open questions (`open-questions.md`), engineering standards (`development.md`).
- `development/architecture.md`: crates, Workers, and which may depend on which.
- `development/threat-model.md`: assets, actors and trust boundaries; `development/review/abuse-cases.md` is the attack checklist that hangs off it; `development/security/research-log.md` records the regular outside-research refresh (D-42).
- `development/review/accessibility.md`: what the Reviewer checks that accessibility tools can't (D-120 to D-125).
- `SECURITY.md`: how to report a vulnerability.
- `development/backlog/`: epics, stories, the wave table, `STORY-TEMPLATE.md`, `plans/` (one reviewed plan per story, D-41) and `followups/` (one file per follow-up).
- `development/runbooks/`: deploys, the launch, Owner sign-in, Lockdown, secret rotation, retention and incidents.
- `AGENTS.md`: how agents work here: survey, plan, plan review, then build and review.
- `development/merge-message-template.md`: every PR is squash-merged into one commit with this message (D-43).
