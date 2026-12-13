# Decisions

Numbered, never renumbered, never edited away. A decision changes only by a new entry that says which one it amends. Each entry says who decided and why.

- **[DECIDED]**: Stephen decided it (date given).
- **[CARRIED]**: carried over from Stephen's standard engineering guidelines; change only by a new entry.
- **[PROPOSED]**: the planner's recommendation. Treated as decided for planning; Stephen can overturn it by saying so, and stories that rely on it list it.

## Principles

These outrank every decision below. Each decision serves them; where one doesn't, the principle wins and a new decision records the fix. They exist to deliver software that is correct, maintainable, scalable and secure.

- **P-1 Functional programming.** Pure functions over immutable data hold the logic; side effects live at the edges. Errors are values, not exceptions. This keeps the system resilient and simple to understand.
- **P-2 Domain-driven design.** The system is split into bounded contexts, each with its own model and a ubiquitous language (`GLOSSARY.md`) that code, tests, stories and conversations all use, so the design can be reasoned about with non-technical owners as well as engineers.
- **P-3 Test-driven, behaviour-style.** Tests are written first and describe behaviour in domain language (Given/When/Then where it fits), so we know what we are testing for rather than chasing coverage.
- **P-4 Cloudflare first.** Cloudflare's products are the first choice for anything we build on. Anything else needs a decision that says why.

**The test of all four:** the code reads and flows so that you can reason about it with others, clearly. When it does, we're doing it right.

---

## Where the decisions are

Each decision is its own file in `requirements/decisions/`, named `D-<number>-<slug>.md` with the number padded to four digits, so the folder lists them in order. A file starts with its `### D-nn Title [TAG]` line; its front matter names its group, and the groups are below. Print them all in order with `development/scripts/numbers.sh index decisions` (add `--full` for the text). A new decision gets its number from the ledger (`numbers.sh claim D --for <ID>`) and its own file; the backlog lint refuses a `### D-` entry in this file (PLAT-0011).

## Groups

### 2026-12-06 fit review

Stephen asked whether the plan forces his standard engineering guidelines onto a project they don't fit. Those guidelines were shaped by long-running, paid pipelines with a lot of domain rules. Polyphony is mostly protocol glue around Cloudflare's own libraries, with two places where the rules are dense: the contract between Cadence and the Motifs, and Job Ranker's scoring. The entries below keep the reasons behind his guidelines and drop the parts whose reasons don't apply here.

### 2026-12-06 principles

Stephen restated the principles above (decided). The entries below are proposals for how the plan applies them where it was vague or had drifted.

### 2026-12-06 hardening

### 2026-12-06 process

### 2026-12-06 build

### 2026-12-06 environments

### 2026-12-06 Tonic

### 2026-12-06 Motif registry and Motif UIs

Stephen asked how Motifs come online and go offline safely, and whether a Motif can show its own interface. He liked the answer: a registry inside Cadence, and interactive UIs rendered inside the visitor's chat client. His principle: agents are first class; a web interface only where one is needed. D-60 to D-64 record how. They are numbered from 60 so planning threads running at the same time don't collide.

### 2026-12-06 Arpeggio

### 2026-12-06 Overture

Overture is the Site context (D-31): the home page, the connection page and the public chat on `stephengilboy.com`. Stephen's direction for it: agents are first class, and a web interface exists only where it helps; Motifs that render interactive UI inside a visitor's own AI client are the model to follow.

### 2026-12-07 Antiphon

Stephen asked for a contact form that isn't one: a "switchboard secretary" that is the first line for anyone who wants to reach him. A visitor (or their agent) says what they want; the Motif works out what it is, tags it, gives it a priority and tells Stephen in the way that priority deserves. D-90 to D-99 record how. They are numbered from 90 so planning threads running at the same time don't collide.

### 2026-12-07 Antiphon intake forms

Stephen asked for the switchboard to adapt: once it knows why someone is getting in touch, it asks for what that kind of message needs, and closes with a line that fits. D-100 to D-104 are reserved for Antiphon after D-90 to D-99.

### 2026-12-07 Fugue

Stephen asked for a blog that isn't one: interactive content; constructive feedback collected, hate and spam dropped without a word; "social media I control", shared how he wants; and visitors' agents that use the Motif to see what's new and respond. D-110 to D-119 record how. They are numbered from 110 so planning threads running at the same time don't collide.

### 2026-12-07 Licence requests and self-hosting

Stephen asked for a way to request a commercial licence through the contact Motif, and whether someone who deploys a Motif themselves gets his content. D-103 and D-104 come from Antiphon's reserved block (D-100 to D-104).

### 2026-12-07 Accessibility

Stephen asked for accessibility and its testing to be planned across the project, and, since the repo is public and hosted CI minutes cost nothing, for CI to spend them on checks that matter. D-63 and D-86 already set WCAG 2.2 AA for views and Overture's pages; these entries widen that to everything a person meets, say how it is proven, and say what automation can't prove. D-120 to D-129 are reserved for accessibility; all ten are used.

### 2026-12-07 Licence

D-120 to D-129 are reserved for accessibility on another branch; this entry takes D-130.

### 2026-12-07 routes

### 2026-12-07 Fugue moderation and the Feed

### 2026-12-07 Gap review

A read-only review of the plan and the code on 2026-12-07 found four places where a decision was missing or two decisions disagreed. Stephen asked for them to be filed. D-140 to D-149 are reserved for this review; D-145 to D-149 are unused.

### 2026-12-07 Deploy pipeline

### 2026-12-07 Dependency advisories

D-185 to D-189 are PLAT-0007's block; this entry takes D-185.

### 2026-12-08 Vulnerability disclosure

D-190 to D-194 are OPS-0006's block; this entry takes D-190.

### 2026-12-07 Access policy (CTR-0005)

D-195 to D-199 are reserved for CTR-0005; D-199 is unused.

### 2026-12-07 CI time

### 2026-12-07 Motif health (CTR-0007)

### 2026-12-08 The Subject pepper

### 2026-12-09 Publishing the Profile (TON-0003)

### 2026-12-12 Review evidence (PLAT-0014)

### 2026-12-12 Grants page (FER-0005)

### 2026-12-12 Owner TOTP (FER-0007)

### 2026-12-13 Decision and follow-up numbers (PLAT-0011)
