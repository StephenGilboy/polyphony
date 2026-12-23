---
id: FER-0008
context: Access
epic: FER
title: Offline backup codes stand in for the Owner's TOTP code
status: done
type: security
wave: null   # after FER-0007
branch: story/FER-0008-backup-codes
model_tier: top
paths:
  - crates/counterpoint/src/owner_backup.rs
  - crates/counterpoint/tests/owner_backup_*.rs
  - edge/workers/fermata/src/domain/owner_backup/**
  - edge/workers/fermata/src/shell/owner_backup/**
  - edge/workers/fermata/test/owner_backup/**
  - edge/workers/fermata/migrations/*_owner_backup_codes.sql
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/schema_export.rs
  - edge/workers/fermata/migrations/0008_owner_backup_codes.sql
  - edge/workers/fermata/src/shell/owner_grant/**
  - edge/workers/fermata/src/domain/owner_grant/**
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/shell/startup.ts
  - edge/workers/fermata/src/shell/oauth/routes.ts
  - edge/workers/fermata/src/shell/oauth/app.ts
  - edge/workers/fermata/src/shell/oauth/log.ts
  - edge/workers/fermata/src/shell/grants_view/**
  - edge/workers/fermata/src/domain/grants_view/**
  - edge/workers/fermata/src/domain/pages/**
  - edge/workers/fermata/src/domain/audit/**
  - edge/workers/fermata/test/**
  - development/scripts/deploy/secrets.json
  - development/scripts/deploy/checks/fermata-d1.mjs
  - development/scripts/deploy/lib/**
  - development/scripts/bootstrap/lib/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/bootstrap/**
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/runbooks/secret-rotation.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
  - development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md
  - development/scripts/bootstrap/bootstrap.sh
  - development/scripts/deploy/staging-live.sh
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/repo-settings/**
  - .github/workflows/deploy.yml
  - development/self-hosting.md
  - requirements/decisions/**
  - GLOSSARY.md
  - development/backlog/followups/**
  - development/threat-model.md
depends_on: [FER-0007, ACC-0002, OPS-0006, OPS-0009]
decisions: [D-34, D-36, D-06, D-25, D-30, D-32, D-35, D-120, D-123, D-142]
blocked_by_oq: []
acceptance:
  - "Given a Pending owner grant, when an unused backup code is entered instead of a TOTP code, then the Grant is released and the code is marked spent"
  - "Given a backup code is used, when it is accepted, then the Owner is emailed at once with the number of codes left and owner_backup_code_used is in the Audit log"
  - "Given the Owner enters a valid Owner code on the Owner's Grants page, when the Owner makes a new backup set, then ten codes are shown once and every code from the old set stops working"
  - "Given a backup code releases, then it works anywhere a TOTP code is asked for: the Pending owner grant and the Owner's all-Grants view"
  - "Given no backup set was ever made, when the Owner opens the Owner's Grants page, then it says so and offers to make one"
  - "Given a backup set exists, when Fermata stores it, then only keyed hashes are stored"
  - "the code form is a native labelled field with autocomplete one-time-code that accepts paste and password managers; a wrong code shows an error summary that takes focus and names the field, and the page passes the a11y testkit (D-123, 3.3.8)"
security:
  - "Given a backup code was already spent, when it is entered again, then it is refused, counts as a failure, and the Owner is alerted"
  - "Given an attacker with the Owner's inbox, when they guess backup codes, then wrong backup codes count toward the same per-Owner lockout as wrong TOTP codes"
  - "Given a backup code with different case, spacing or hyphens, when it is entered, then it is normalised the same way it was when generated and nothing else is accepted"
  - "Given someone without a valid code, when they ask to generate a new backup set, then it is refused and the old set still works"
  - "Given the backup code hashes leak, when an attacker holds them, then they cannot be reversed without the pepper secret"
  - "Given any request, when Fermata logs or responds, then no backup code, hash or pepper appears"
  - "Given two requests race with the same backup code, when both are checked, then exactly one is accepted and the other counts as a failure"
  - "Given the pepper is missing or malformed, when a backup code is entered, then it is refused and counted, and no set can be made"
  - "Given making a new set fails partway, then the old set still works"
  - "Given a new set is made, then the Owner is alerted at once"
tasks:
  - owner_backup.rs in Counterpoint - BackupCode parsing and normalisation, spend rules, shared lockout with owner_totp
  - Fermata domain - BackupSet value and transitions (active, spent code, replaced)
  - Fermata shell - generation with crypto.getRandomValues, HMAC-SHA256 with the pepper as a non-extractable key, D1 table, show-once page, alert email
  - Retire the bootstrap's backup codes (Stephen's card 2026-12-13, Fermata makes every set)
---

## Intent
Stephen can still release his own Grants and press the panic button if his authenticator is lost, and every use of a code is loud.
