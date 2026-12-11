# @polyphony/logging

The one logger every Worker writes through (OPS-0004, D-305). `logger({ worker, environment, outcomes, names, paths, verified })` returns `event(outcome, fields)`, `problem(outcome, fields)` and `error(e, fields)`; each writes one JSON line with `request_id`, `worker`, `environment` and `outcome` first.

Every field has one narrow kind, so a visitor's email, a token, a link, Message text or Response text has no field to land in:

| Field | Kind |
| --- | --- |
| `claims` | Counterpoint's `VerifiedClaims` (nominal), written only when `verified` (Counterpoint's `isVerifiedClaims`) accepts the object: `request_id` (a UUID), `subject` (a SubjectId or `chat`) and `grant_id` (an opaque id); else all three are `"invalid"` |
| `request_id` | the platform's UUID (`crypto.randomUUID()`), for a line with no claims |
| `outcome` | the Worker's own closed list (plus `error`) |
| `motif`, `tool` | the Worker's own closed list of names; `tool` also takes `unknown`, for a name the Worker doesn't list |
| `reason` | code words joined by `:` (snake, kebab, PascalCase or an upper-case constant, at most 32 characters, never a hex group); with `paths`, also a parser's path into signed config (Tonic) |
| `kid` | Counterpoint's `LoggableKid` (a key id's shape, `[a-z0-9-]{1,32}`) |
| `status` | 100 to 599 |
| `duration_ms`, `count`, `counts.*` | non-negative integers |
| `profile_version` | the Worker's version brand, the logger's type parameter `V` (Tonic's `ProfileVersion`, a SHA-256 in base64url); no other Worker can write it |

A value that fails its kind is written as `"invalid"`. A key the type doesn't know doesn't compile, and at runtime is dropped and counted (`dropped`). `problem` is `event` through `console.error`, for a line Workers Issues should group (a Worker that can't serve). `error(e)` writes through `console.error` (so Workers Issues groups it) with only the error's class from a fixed list, never its message.

The gate's console check (`development/scripts/edge/console-check.mjs`, run by `edge-lint`) refuses `console` anywhere under `edge/workers/*/src` and `edge/packages/*/src` but in exact allowed files: this package's `src/index.ts`, and Cadence's and Fermata's old logger files until OPS-0004 PR 4.
