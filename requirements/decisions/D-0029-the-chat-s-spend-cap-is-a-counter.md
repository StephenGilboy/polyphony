---
group: "2026-12-06 fit review"
---

### D-29 The chat's spend cap is a counter, not a ledger [DECIDED 2026-12-06, amends D-13]
While the chat calls only Workers AI (OQ-02 default), the cap is a daily counter of requests and tokens per model in one Durable Object, refusing past a limit kept in config (D-06). The reserve/commit/release ledger in micro-dollars (D-13) comes back only if a paid third-party model becomes callable.
*Why:* the ledger exists to stop real money leaking on retries and partial failures across a long pipeline. A per-request Workers AI call has no partial state to release; the risk is abuse volume, which a counter caps.

### Kept as they are
Newtypes for ids and Scopes; test-first stories with acceptance lines as test names; one story per branch, PR and review; tiered reviewers; the gate and the backlog lint; generated contract types; signed claims; secrets and limits out of the repo; PR notes with Surprises. These protect correctness and make the agent-built process visible, which is half of what this project is for.
