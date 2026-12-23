---
id: INFRA-0009
context: Platform
epic: INFRA
title: Token permission groups are checked by scope before, after and between bootstrap runs
type: security
wave: null
branch: story/INFRA-0009-token-scope-guard
model_tier: top
paths:
  - development/scripts/infra/lib/token-policies.mjs
  - development/scripts/infra/lib/state-bootstrap.mjs
  - development/scripts/tests/infra/**
  - development/scripts/bootstrap/bootstrap.sh
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/bootstrap/lib/state-rotation.mjs
  - development/scripts/tests/bootstrap/**
  - development/scripts/deploy/token-check.sh
  - development/scripts/deploy/lib/token-check.mjs
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/deploy/inventory.json
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/deploy/**
  - development/scripts/repo-settings/settings.json
  - .github/workflows/drift.yml
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/threat-model.md
  - requirements/decisions/D-0424-a-read-only-token-checks-ci-s-tokens-once-a-week.md
  - development/backlog/pr-notes/INFRA-0009.md
depends_on: [INFRA-0004, OPS-0004, OPS-0009]
decisions: [D-47, D-150, D-172, D-424]
blocked_by_oq: []
acceptance:
  - "Given the bootstrap's pre-check (by name and scope since #71), when a spec of the four API tokens, the six state tokens or the reader names a permission the account offers only at another scope, then the run still fails before any write, naming the permission and the scope it needs (a regression test pins it)"
  - "Given a token the bootstrap has just made or brought in line, when it reads the token back, then its permissions, scopes and resources are exactly its spec's, before a new value is stored, or the run fails naming the token and the finding, never a value"
  - "Given any of the bootstrap's tokens that differs from its spec, when the weekly check runs, then it fails naming the token and the finding"
  - "Given a run that stops at any comparison or write, when the bootstrap runs again, then every API token works and GitHub holds its value, and no state token that GitHub holds any copy of was made, rolled or deleted"
  - "Given any finding, when the Owner runs the command it names, then the finding is gone; where there is no command yet, it gives the steps by hand"
  - "Given a root with some but not all of its state credentials, when the bootstrap runs, then it stops before any change and names what is missing"
  - "Given a token that is gone while GitHub still lists its secret, or one that has expired, when a plain run starts, then it stops before any change and names it; given neither token nor secret, then the token is made"
  - "Given an expired token, when it is replaced, then a new one is made and the old one is never renewed, and an expired leftover beside an active token of the same name is no finding"
  - "Given --check-tokens, when the Owner runs it, then it compares every token and changes nothing"
  - "Given more tokens than one page holds, when the bootstrap looks for one, then it finds it, and two active ones with the same name stop the run"
security:
  - "Given Cloudflare lists two permission groups with one name (one per scope), when the bootstrap resolves a token's permissions, then it never puts a zone-scoped group into an account policy, or the reverse"
  - "Given a token edited by hand in the dashboard, when the weekly check runs, then a group outside its spec or at the wrong scope fails the check rather than passing until the next deploy's 403"
  - "Given a token edited to have no expiry, a longer one, an address filter or a start date, then the check fails"
  - "Given the weekly check's credential, then it can read tokens and change nothing, and it is in the drift environment only"
  - "Given any outcome of the check, then the public log holds only token names the code knows, and no id, resource, date, filter or part of a value"
  - "Given the drift workflow, then only the tokens job gets the reader, and no OpenTofu process does"
tasks:
  - "PR 1: one matcher and one comparison for all ten tokens; correcting everything the spec fixes with the value kept; the order around each write; whole lists, expired tokens included; state tokens sorted in the pre-check; --check-tokens; the steps by hand."
  - "PR 1's fake Cloudflare hides expired tokens unless asked and refuses to renew one."
  - "Before PR 1 merges, the Owner runs bootstrap.sh --check-tokens from its branch (read-only)."
  - "PR 2: the polyphony-token-reader token and its inventory row, the tokens job in drift.yml, the threat model."
  - "Before PR 2 merges, the Owner runs the bootstrap from its branch, which makes the reader."
  - "Record in the bootstrap runbook the Dec 11 hand repair of polyphony-deploy-staging and polyphony-drift-readonly, how to read a finding, and the steps by hand for a state token."
---

## Intent
A Cloudflare API token with the wrong permissions fails only later, as a generic 403 (code 1010) in a deploy, and the dashboard shows it only as "Other selected permissions". Cloudflare lists some group names twice, once per scope, and the bootstrap once matched by name alone, which broke staging's plan. #71 fixed the lookup. This story makes such a mistake fail loudly at every point it could come back: in the pre-check, around each write, and once a week in between, which also catches a token someone changed by hand.

## Interface
- `tokenFindings(token, spec, groups, ids, now)`: pure, from a token as Cloudflare reports it to findings that name the token, what differs and the command that clears it.
- `bootstrap.sh --check-tokens`: the same comparison on the Owner's machine; read-only.
- `development/scripts/deploy/token-check.sh`: the weekly look, in a job of its own.

## Notes
- Plan: `development/backlog/plans/INFRA-0009.md`.
- Root cause and the Dec 11 repair: #71's description.
- Compare group ids with `/user/tokens/permission_groups`, never names.
- Order: OPS-0005 PR 5, then PR 1. PR 2 comes after OPS-0007's PRs 1 to 3 and a green drift run on `main`. That isn't in `depends_on`, because it would hold PR 1 too. OPS-0007 PR 1 starts by 25 January 2027 whatever else has merged; if this story is late, it goes first.
- The reader is Stephen's choice (D-424). If he prefers no new token, PR 2 isn't built and `--check-tokens` is the check.

## Out of scope
- The scope-aware lookup itself (#71).
- Rotating tokens, and replacing a state token that expired or lost a copy by a command (OPS-0007 PR 1).
