# @polyphony/logging

The one logger every Worker writes through (OPS-0004, D-305). `logger({ worker, environment, outcomes, names, paths })` returns `event(outcome, fields)` and `error(e, fields)`; each writes one JSON line with `request_id`, `worker`, `environment` and `outcome` first.

Every field has one narrow kind, so a visitor's email, a token, a link, Message text or Response text has no field to land in:

| Field | Kind |
| --- | --- |
| `claims` | Counterpoint's `VerifiedClaims`: writes `request_id`, `subject` and `grant_id`, each checked against its `ids.rs` shape |
| `request_id` | the platform's UUID (`crypto.randomUUID()`), for a line with no claims |
| `outcome` | the Worker's own closed list (plus `error`) |
| `motif`, `tool` | the Worker's own closed list of names |
| `reason` | code words joined by `:` (snake, kebab, PascalCase or an upper-case constant, at most 32 characters, never a hex group); with `paths`, also a parser's path into signed config (Tonic) |
| `kid` | a key id (`[a-z0-9-]{1,32}`) |
| `status` | 100 to 599 |
| `duration_ms`, `count`, `counts.*` | non-negative integers |
| `profile_version` | a SHA-256 in base64url |

A value that fails its kind is written as `"invalid"`. A key the type doesn't know doesn't compile, and at runtime is dropped and counted (`dropped`). `error(e)` writes through `console.error` (so Workers Issues groups it) with only the error's class from a fixed list, never its message.

The gate's console check (`development/scripts/edge/console-check.mjs`, run by `edge-lint`) refuses `console` anywhere under `edge/workers/*/src` but in the Workers on its exemption list (Cadence and Fermata, until OPS-0004 PR 4).
