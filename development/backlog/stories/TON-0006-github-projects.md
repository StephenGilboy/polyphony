---
id: TON-0006
context: Profile
epic: TON
title: Public GitHub projects feed
type: edge
wave: null   # gathering: OQ-15
branch: story/TON-0006-github-projects
model_tier: top
paths:
  - edge/workers/motif-tonic/**
depends_on: [TON-0002, TON-0005]
decisions: [D-33, D-35, D-38, D-42, D-48, D-49]
blocked_by_oq: [OQ-15]
acceptance:
  - "a scheduled job reads the public repositories of the GitHub account named in the Profile document and stores a snapshot beside the current Profile version"
  - "only repositories the Profile document lists, or that carry a topic it names, are kept"
  - "each kept repository has only name, description, URL, primary language, last push date and stars"
  - "tonic.projects returns the published projects followed by the snapshot's repositories, each marked with its source"
  - "Given GitHub is unreachable, when the job runs, then the previous snapshot stays and tonic.projects still answers"
security:
  - "Given a repository description with markup, control characters or a non-https link, when the snapshot is built, then that field is dropped and the rest is kept"
  - "Given a repository description that tells a model to do something, when served, then it is returned as a data field and nothing in Tonic acts on it"
  - "Given a redirect or a response from a host other than api.github.com, when fetched, then it is refused"
  - "Given a response larger than the size limit, when fetched, then it is dropped without parsing"
tasks:
  - outlined after OQ-15 is answered
---

## Intent
Keep Tonic's list of projects current with what Stephen actually ships in public, without him editing the profile each time.

## Notes
Adds Tonic's first outbound call, a new boundary (GitHub to Tonic), so the threat model gains a row in this story's PR. GitHub is the source, not a Cloudflare service; D-33 already lists GitHub as an exception for source and CI, and this story extends that with a reason.
