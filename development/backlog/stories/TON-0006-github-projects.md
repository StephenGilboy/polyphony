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
  - edge/workers/motif-tonic/**
  - development/threat-model.md
  - requirements/decisions.md
depends_on: [TON-0002, TON-0005]
decisions: [D-33, D-35, D-38, D-42, D-48, D-49, D-50, D-51]
blocked_by_oq: []
acceptance:
  - "a scheduled job reads the public repositories of the GitHub account named in the Profile document and stores a snapshot beside the current Profile version"
  - "only repositories the Profile document lists, or that carry a topic it names, are kept"
  - "each kept repository has only name, description, URL, primary language, last push month and stars, and its source is the repository's own public URL"
  - "tonic.projects returns the published projects followed by the snapshot's repositories, each marked with its source"
  - "Given GitHub is unreachable, when the job runs, then the previous snapshot stays and tonic.projects still answers"
security:
  - "Given a repository description with markup, control characters, an email address, a phone number or a non-https link, when the snapshot is built, then that field is dropped and the rest is kept"
  - "Given a repository description that tells a model to do something, when served, then it is returned as a data field and nothing in Tonic acts on it"
  - "Given a redirect or a response from a host other than api.github.com, when fetched, then it is refused"
  - "Given a response larger than the size limit, when fetched, then it is dropped without parsing"
  - "Given a repository not listed and without a named topic, when the snapshot is built, then it is left out, so a new repository is never published by accident"
  - "Given a snapshot in KV, when it is read, then it is re-validated, and any repository the current signed Profile document doesn't list or match by topic is never served, so a forged snapshot can at most change fields of repositories Stephen named"
tasks:
  - outlined by the plan; adds a PROPOSED D-33 exception for the outbound GitHub call and a threat-model boundary
---

## Intent
Keep Tonic's list of projects current with what Stephen actually ships in public, without him editing the profile each time. Public repositories are a public source (D-50).

## Notes
Adds Tonic's first outbound call, a new boundary (GitHub to Tonic), so the threat model gains a row and D-33 a PROPOSED exception in this story's PR. The snapshot is Tonic's first KV write and is not signed by the content source, so this story's PR adds a PROPOSED amendment to D-48 (unsigned, Tonic-written snapshot limited to repositories the signed document names) and updates the B10 accepted risk.
