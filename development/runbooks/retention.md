# Runbook: the retention run and Forget me

Fermata deletes Visitors' records on the schedule in Counterpoint's retention table (D-39, D-329, D-364), and a Visitor can delete theirs at once with Forget me on the Grants page. This page says what runs, how to see that it ran, and what to do when it fails.

## What runs

- **The retention run** is part of Fermata's hourly cron, after the Owner's alert digests and stale Pending owner grants. Each record kind is its own step, in this order: Sign-in links (their requests go with them), Grants sessions, ended Pending owner grants, retired refresh tokens, Audit entries past the year, and Subjects whose last Grant ended long enough ago. Every cutoff comes from Counterpoint; the shell does no time arithmetic.
- Each step deletes a fixed batch by key, so a backlog drains over several hours. A step that fails is logged and the others still run; the next hour picks up where it stopped. Nothing still in its period is deleted, because every delete is keyed by a cutoff.
- The configured Owner's Subject row is never deleted by the run. The Owner's other records go by age like anyone's.
- **Forget me** runs in the Visitor's own request: every Grant gets its end entry first (every token is refused from then on), then one batch deletes the Subject's address, Sign-in links, Grants sessions, last-used rows and retired tokens behind a `forgotten` Audit entry, then the OAuth library's records go. The Owner is refused and told so.

## See that it ran

Fermata writes one log line per step and run, with the step and a count, never an email or a SubjectId:

- `retention_ran` with `reason` (the step) and `count` (rows deleted).
- `retention_failed` with `reason` (the step that failed).
- `grants_forgotten` when a Visitor pressed Forget me; `forget_failed` when a press answered "try again"; `forget_revoke_failed` when the library kept a record after a press (its tokens are refused anyway).

Owner: read the lines with the Workers logs for the environment's Fermata Worker, filtered on the outcome names above.

## When `retention_failed` repeats

1. Note the step it names. One failure an hour apart that clears on the next run needs nothing.
2. If the same step fails run after run, the batch is not draining: look for a D1 error in the same hour's lines (a migration not applied, a table renamed, D1 unavailable).
3. A `subject` step that fails every run with nothing else wrong usually means a Subject's records can't be read; the other steps still run, so no other data waits.
4. Open a follow-up naming the step and the error line, and fix it in a PR. Nothing here needs a manual delete: once the step works, the next run deletes everything due.

## When `forget_failed` repeats

The Visitor saw "try again". Nothing was deleted, and pressing again is safe. Repeated failures mean D1 or the OAuth library is failing for that request: check the same lines as above. Staging's mail capture holds only test addresses and is not a Visitor's store.
