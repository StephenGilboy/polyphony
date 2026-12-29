---
id: TON-0006
context: Profile
epic: TON
title: Public GitHub projects feed
type: edge
wave: null   # after TON-0005
branch: story/TON-0006-github-projects
model_tier: top
paths:
  - edge/packages/tonic/**
  - edge/workers/motif-tonic/**
  - development/live/tonic/**
  - development/scripts/tests/live/**
  - development/runbooks/alerts.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
  - requirements/decisions/D-0423-tonic-reads-the-owner-s-chosen-public-repositories-from-github.md
  - development/backlog/pr-notes/TON-0006.md
depends_on: [TON-0002, TON-0005]
decisions: [D-33, D-35, D-38, D-42, D-48, D-49, D-50, D-51, D-351, D-423]
blocked_by_oq: []
acceptance:
  - "a scheduled job reads the public repositories of the GitHub account the Profile document names, by name and account number, and stores a signed snapshot beside the current Profile version"
  - "only repositories the Profile document lists, or that carry the topic it names, are kept"
  - "each kept repository has only its name, primary language, last push month and stars, the description the Owner approved in the signed Profile if there is one, and its public URL, built by Tonic from the account and name, which is also its source"
  - "tonic.projects returns the published projects, and the repositories as a second list with its own date, each with its source"
  - "Given GitHub is unreachable, when the job runs, then the previous snapshot stays and tonic.projects still answers; after 3 days without a good answer the repositories are no longer shown, and the published projects still are"
  - "Given a Profile without a github part, when the job runs, then nothing is fetched, the stored snapshot is deleted, and tonic.projects answers exactly as before"
  - "Given a Profile whose github part was removed, when the job has run and the same part is published again, then no repository is shown until a new fetch"
  - "Given a github part and no snapshot yet, when tonic.projects is called, then repositories is an empty list with a null date"
  - "Given a draft with a changed github part, when the Owner reads the publish diff, then it shows each new value itself, the whole description included"
security:
  - "Given any description on GitHub, when the snapshot is built or served, then it is never stored or served, whatever it holds; an approved one passed the Profile's text rules and both nets; a bad name drops the repository, a bad language only itself"
  - "Given a new or changed description on GitHub, then no answer changes until the Owner publishes it"
  - "Given an approved description, a name or a language that tells a model to do something, when served, then it is returned as a data field and nothing in Tonic acts on it"
  - "Given a redirect or a response from a host other than api.github.com, when fetched, then it is refused"
  - "Given a response larger than the size limit, when fetched, then it is dropped without parsing"
  - "Given a repository not listed and without the named topic, when the snapshot is built, then it is left out, so a new repository is never published by accident"
  - "Given a snapshot in KV that Tonic didn't sign for this environment, then it is never served, and a genuine one shows only what the current signed Profile still chooses"
  - "Given a repository made private while GitHub keeps refusing us, then it is gone 3 days after the last good fetch at the latest, and at once when the Owner publishes a Profile that no longer chooses it by name or by topic"
  - "Given any request to GitHub, then it carries no credential"
  - "Given an account name now held by someone else, when the job runs, then nothing of theirs is kept"
  - "Given any failure of the job, when it logs, then the line holds a fixed reason and no name, address or text from GitHub"
tasks:
  - "PR 1: the github part of the Profile document (shape, schema, nets, a diff that shows the new values) and the backup declaration for the snapshot's key."
  - "PR 2: keep, sign, read back and answer; nothing makes a snapshot yet."
  - "PR 3: the hourly job with its deletion, the Cron Trigger, the alert line, the live check, the threat model and the runbook page."
  - "PR 3's review looks for: the log lines as code words joined by a colon, tested as printed and quoted exactly in the runbook; the snapshot removed while PR 3 is still the running code; what becomes of the Cron Trigger on a revert."
  - "After PR 3: read staging's log for three days before production's Profile gets a github part."
---

## Intent
A Visitor who asks Tonic about the Owner's projects sees what he has in public on GitHub now, without him editing the Profile for each new repository or star. He decides what may appear: a repository he didn't choose never does, and no description is shown until he has said yes to its words. Public repositories are a public source (D-50).

## Interface
- The Profile document's optional `github` part: `account`, `account_id`, `repositories`, `topic`, `descriptions`. Leaving it out is the off switch.
- `tonic.projects` gains `repositories` and `repositories_as_of`. `tonic.search` doesn't cover them.
- KV key `repositories/snapshot`, signed under a label of its own.

## Notes
- Plan: `development/backlog/plans/TON-0006.md`.
- Tonic's first outbound call, so the threat model gains a boundary (GitHub to Tonic) in PR 3. D-423 records the exception to D-33 and what it amends.
- GitHub's allowance without a credential is counted per address, and Workers share theirs. If staging gets fewer than one good fetch a day, a token is the fallback, with Stephen's yes.
- The account, the names, the topic and the descriptions go into the Profile through Tonic's own Tools, never into this repo.
