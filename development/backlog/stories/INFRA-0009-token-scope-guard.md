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
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/tests/bootstrap/**
  - development/scripts/deploy/drift.sh
  - development/scripts/deploy/lib/**
  - development/scripts/tests/deploy/**
  - .github/workflows/drift.yml
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/scripts/infra/lib/state-bootstrap.mjs
  - development/scripts/tests/infra/**
  - development/backlog/followups.md
  - development/backlog/pr-notes/INFRA-0009.md
  - requirements/decisions.md
depends_on: [INFRA-0004, OPS-0004, OPS-0009]
decisions: [D-47, D-150, D-172]
blocked_by_oq: []
acceptance:
  - "Given the bootstrap's pre-check (by name and scope since #71), when a token spec names a permission the account offers only at another scope, then the run still fails before any write, naming the permission and the scope it needs (a regression test pins it)"
  - "Given a token the bootstrap has just made or brought in line, when it reads the token back, then every permission group's scopes include its policy's scope, or the run fails naming the token and the group, never a value"
  - "Given a deploy token whose permission group has drifted to the wrong scope, when the scheduled drift check runs, then it fails naming the token and the group"
security:
  - "Given Cloudflare lists two permission groups with one name (one per scope), when the bootstrap resolves a token's permissions, then it never puts a zone-scoped group into an account policy, or the reverse"
  - "Given a token edited by hand in the dashboard, when the drift check runs, then a group outside its spec or at the wrong scope fails the check rather than passing until the next deploy's 403"
tasks:
  - "Pin #71's name-and-scope pre-check (missingPermissionGroups) with a regression test; the check itself shipped in #71."
  - After createToken and ensureTokenPermissions, read the token back and assert each group's scopes include its policy's resource scope.
  - "The R2 state tokens (development/scripts/infra/lib/state-bootstrap.mjs) resolve groups by name only, outside the pre-check, after other writes: give them the same matcher and pre-check (from the #71 review)."
  - tokenPolicies refuses a permission whose scope is neither account nor zone, instead of dropping it.
  - permissionGroups reads every page Cloudflare returns (or the plan shows the endpoint is unpaginated), and the matcher skips groups Cloudflare marks not selectable.
  - Record in the bootstrap runbook the Dec 11 hand repair of polyphony-deploy-staging and polyphony-drift-readonly, and how to check a token's groups by id and scope.
  - The drift workflow checks the four bootstrap tokens' groups the same way; the plan decides which credential may read token policies (a read-only token cannot read other tokens without API Tokens Read).
---

## Intent
A Cloudflare API token whose permission group has the wrong scope fails only later, as a generic 403 (code 1010) in a deploy, and the dashboard shows it only as "Other selected permissions". Cloudflare lists some group names twice, once per scope, and the bootstrap matched by name. It twice wrote the zone-scoped "Access: Apps and Policies" group into an account policy, which broke staging's plan. #71 fixes the lookup. This story makes the same mistake fail loudly at every point it could come back: the pre-check, right after a write, and on the schedule between runs.

## Interface
- `missingPermissionGroups(groups)` answers `{ name, scope }` pairs (since #71).
- `assertTokenScopes(token, groups)`: pure, from a token's policies and the permission-group list (id plus scopes) to findings naming the token and the group.

## Notes
- Root cause and the Dec 11 repair: #71's description. #71 made the lookup scope-aware, and #138 made staging's plan clean, so the drift check has a clean baseline to fail against.
- Compare group ids with `/user/tokens/permission_groups`, never names.
- The drift check may need a credential that can read token policies. If none of the existing ones can without widening a read-only token, the plan brings that choice to Stephen.

## Out of scope
- The scope-aware lookup and pre-check themselves (#71).
- Rotating the tokens (OPS-0007).
