---
id: FER-0008
context: Access
epic: FER
title: Offline backup codes stand in for the Owner's TOTP code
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
  - edge/packages/counterpoint/**
depends_on: [FER-0007, ACC-0002]
decisions: [D-34, D-36, D-06, D-25, D-30, D-32, D-35, D-120, D-123, D-142]
blocked_by_oq: []
acceptance:
  - "Given a Pending owner grant, when an unused backup code is entered instead of a TOTP code, then the Grant is released and the code is marked spent"
  - "Given a backup code is used, when it is accepted, then the Owner is emailed at once with the number of codes left and owner_backup_code_used is in the Audit log"
  - "Given the Owner enters a valid TOTP code, when a new backup set is generated, then ten codes are shown once and every code from the old set stops working"
  - "Given a backup set exists, when Fermata stores it, then only keyed hashes are stored"
  - "the code form is a native labelled field with autocomplete one-time-code that accepts paste and password managers; a wrong code shows an error summary that takes focus and names the field, and the page passes the a11y testkit (D-123, 3.3.8)"
security:
  - "Given a backup code was already spent, when it is entered again, then it is refused, counts as a failure, and the Owner is alerted"
  - "Given an attacker with the Owner's inbox, when they guess backup codes, then wrong backup codes count toward the same per-Owner lockout as wrong TOTP codes"
  - "Given a backup code with different case, spacing or hyphens, when it is entered, then it is normalised the same way it was when generated and nothing else is accepted"
  - "Given someone without a valid code, when they ask to generate a new backup set, then it is refused and the old set still works"
  - "Given the backup code hashes leak, when an attacker holds them, then they cannot be reversed without the pepper secret"
  - "Given any request, when Fermata logs or responds, then no backup code, hash or pepper appears"
tasks:
  - owner_backup.rs in Counterpoint - BackupCode parsing and normalisation, spend rules, shared lockout with owner_totp
  - Fermata domain - BackupSet value and transitions (active, spent code, replaced)
  - Fermata shell - generation with crypto.getRandomValues, HMAC-SHA256 with the pepper as a non-extractable key, D1 table, show-once page, alert email
---

## Intent
Stephen can still release his own Grants and press the panic button if his authenticator is lost, and every use of a code is loud.
