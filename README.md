# Polyphony

Stephen Gilboy's personal MCP server, source-available. Any AI client can connect to `stephengilboy.com`, ask about Stephen and his work, and (with the right token) use the apps that sit behind it. The site's chat shows the same thing to people without an AI client.

It is also a worked example: a small, secure, multi-service system on Cloudflare, planned in stories and built by coding agents under review gates, with a Rust core for every rule.

> **Status (Dec 7, 2026):** building. The contract crate (Counterpoint), the core domain crates for three Motifs, the gate, CI and the infrastructure code are on `main`; nothing is deployed yet. `development/backlog/readiness.md` shows what is next. New here? Start with `requirements/product.md`, then `requirements/decisions.md`.

## The parts

| Name | What it is |
| --- | --- |
| **Cadence** | The gateway Worker. The only public MCP endpoint. Checks the token, shows only the tools in its scope, forwards each call to a Motif with signed scope claims. |
| **Fermata** | The authorization server Worker. Signs people in by email link, issues tokens, expires and revokes them, and records when each was last used. |
| **Counterpoint** | The contract crate: tool manifests, scopes, scope claims and their signatures. Cadence and every Motif depend on it. |
| **Motif** | One app behind Cadence, as its own Worker with no public route. |
| **Tonic** | The profile Motif: answers questions about Stephen. |
| **Overture** | The chat page and MCP connection page on stephengilboy.com. |
| **Arpeggio** | The ranking Motif: ranks options against a weighted rubric with must-haves, and says why. |
| **Antiphon** | The contact Motif: a switchboard instead of a contact form. Takes a visitor's message, asks back for what's missing, triages it and tells Stephen at the pace it deserves. |
| **Fugue** | The writing Motif: Stephen's posts and notes, which visitors' agents follow and answer. Hate and spam are dropped without a word, constructive answers are collected, and only the ones Stephen features, with their sender's consent, are ever public. Posts are readable on the web; answering happens through an agent. |

The words are defined in `GLOSSARY.md`; use them in code.

## Run your own

Polyphony is meant to be deployed by anyone, as their own (D-104): whoever deploys it is its Owner, and nothing of the upstream Owner's (host, zone, name, email or account) is in the code or config you deploy. Hosts and your identity are deploy config, your content comes from your own sources, and the repo holds only synthetic samples. `development/self-hosting.md` lists every value, secret, content source and sample you fill in, and where each one lives. The licences (D-130) cover non-commercial use: `LICENSE` for the code, `LICENSE-CONTENT` for the content.

## Where things are

- `requirements/`: what we're building and why (`product.md`), decisions (`decisions.md`), open questions (`open-questions.md`), engineering standards (`development.md`).
- `development/architecture.md`: crates, Workers, and which may depend on which.
- `development/review/accessibility.md`: what the Reviewer checks that accessibility tools can't (D-120 to D-125).
- `development/threat-model.md`: assets, actors and trust boundaries; `development/review/abuse-cases.md` is the attack checklist that hangs off it; `development/security/research-log.md` records the regular outside-research refresh (D-42).
- `SECURITY.md` (from PLAT-0005): how to report a vulnerability.
- `development/backlog/`: epics, stories, the wave table, `STORY-TEMPLATE.md`, and `plans/` (one reviewed plan per story, D-41).
- `AGENTS.md`: how agents work here: survey, plan, plan review, then build and review.
- `development/merge-message-template.md`: every PR is squash-merged into one commit with this message (D-43).
