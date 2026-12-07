---
id: FER-0002
context: Access
epic: FER
title: Fermata Worker and its storage - Subjects, last-used and the Audit log in D1
type: edge
wave: 7
branch: story/FER-0002-fermata-storage
model_tier: top
paths:
  - edge/workers/fermata/**
  - infra/**
depends_on: [CTR-0005, INFRA-0004, INFRA-0005]
decisions: [D-08, D-09, D-11, D-24, D-26, D-27, D-30, D-32, D-35, D-39, D-44, D-46, D-47, D-104]
blocked_by_oq: []
acceptance:
  - "Fermata is a TypeScript Worker with src/domain and src/shell (D-30); its wrangler.jsonc has workers_dev and preview URLs off, env.staging and env.production named polyphony-fermata-<environment>, and no routes yet"
  - "Fermata's D1 database per environment is declared in OpenTofu as polyphony-fermata-<environment> (D-47), created by the pipeline, and production's is created empty"
  - "migrations create three tables: Subjects (SubjectId, normalised email, created), last-used (one row per Grant) and the Audit log (append-only)"
  - "Given an email, when Fermata looks up its Subject, then the SubjectId is HMAC-SHA256 of Counterpoint's normalise_email bytes with the Subject pepper (D-11), and the same email in any letter case gives the same Subject"
  - "Given a Subject is looked up twice, then one row exists (idempotent upsert), and the email is stored only in Subjects"
  - "Given a last-used time for a Grant, when it is recorded, then the row keeps the later of the stored and the new time, so writes in any order converge (D-09)"
  - "Given an Audit log entry for granted, refreshed, revoked or expired, when it is written, then it holds the time, the kind, the SubjectId, the client id and name, and the Scopes, and never an email (D-26, D-39)"
  - "Given the Owner's view or the connection page, when they read the Audit log, then they read it through one domain function that orders entries newest first and pages them"
  - "the Worker is tested in the Workers pool against a real local D1 (D-27), with a fixed test pepper from the testkit"
security:
  - "Given the Audit log, when Fermata's code is searched, then the only statements on it are INSERT and SELECT, except the retention module's DELETE (FER-0010), pinned by a test"
  - "Given an email with SQL or control characters, when it is stored, then it goes in only as a bound parameter, or is refused by normalise_email"
  - "Given any log line or error Fermata writes, then it holds the SubjectId at most, never the email or the pepper"
  - "Given the Subject pepper, when the Worker starts, then it is imported once per isolate as a non-extractable HMAC key, and a missing pepper stops the Worker rather than falling back to any value"
  - "Given staging and production, then each has its own database and pepper; nothing is copied between them (D-46)"
tasks:
  - scaffold edge/workers/fermata (package, tsconfig, wrangler.jsonc, Vitest Workers pool, boundary lint as the other Workers)
  - D1 per environment in OpenTofu through INFRA-0002's storage module; the pepper made by the deploy's secret generation (D-47)
  - migrations; domain types Subject, LastUsed, AuditEntry; shell repositories
---

## Intent
Fermata gets a home and the three small tables D-26 says it adds beside the OAuth library's store, so every later Fermata story writes to a schema that already keeps emails in one place and the Audit log append-only.

## Interface

```ts
// src/domain (pure)
export type AuditKind = "granted" | "refreshed" | "revoked" | "expired";  // FER-0007 and FER-0009 add theirs
export interface AuditEntry { at: number; kind: AuditKind; subject: string; client: { id: string; name: string }; scopes: string }
// src/shell
export interface Subjects { subjectFor(email: string): Promise<{ subject: string }> }
export interface LastUsed { record(grant: string, at: number): Promise<void>; read(grants: string[]): Promise<Map<string, number>> }
export interface AuditLog { append(entry: AuditEntry): Promise<void>; page(filter: { subject?: string }, cursor?: string): Promise<{ entries: AuditEntry[]; next?: string }> }
```

## Notes
- Grants and tokens stay in the OAuth library's KV store (D-26); FER-0004 adds that namespace.
- Who the Owner is comes from deploy config as a SubjectId (D-104), not from this table.
- Fermata gets no routes here; FER-0004 adds them, so the first deploy serves nothing.

## Out of scope
The OAuth flow (FER-0004), sign-in (FER-0003), the Grants page (FER-0005), retention and Forget me (FER-0010).
