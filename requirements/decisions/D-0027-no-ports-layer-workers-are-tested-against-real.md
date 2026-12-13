---
group: "2026-12-06 fit review"
---

### D-27 No ports layer; Workers are tested against real local bindings [DECIDED 2026-12-06]
The Rust crates are pure and do no IO, so they need no ports. TS Workers are tested in Vitest's Workers pool against real local D1, KV, Durable Objects and service bindings. Fakes exist only for services outside Cloudflare's local runtime: Turnstile, Email Sending and Workers AI.
*Why:* ports exist so application code can be tested without real adapters. Here the local runtime is the real thing, so hand-written fakes would test our fakes, not our Workers.
