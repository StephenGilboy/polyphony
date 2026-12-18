---
id: FU-759
picked_up_by: "Its own fix PR"
status: "done: this PR (recordUse calls recordLastUsed as a method; a test crosses the real binding)"
---

Found while building OVT-0003 PR 2. Cadence's Fermata authority reports last-used (D-09) with `record.call(fermata, grant)` (`edge/workers/cadence/src/shell/auth/fermata.ts`, `recordUse`). Against a real service binding, workerd's RPC stub treats `.call` as a remote method name: a Workers-pool check on the FERMATA binding answered `TypeError: The RPC receiver does not implement the method "call".` for both `lockdownState` and `validateToken`. If that holds for `recordLastUsed`, every report rejects, Cadence logs `last_used_failed` and Fermata's last-used never moves in staging or production. Cadence's tests use the testkit authority (a plain object), so none crosses the real binding with `recordUse`. Fix: call `fermata.recordLastUsed(grant)` as a method, and add a Workers-pool test through the fake Fermata binding; check staging's logs for `last_used_failed` first to confirm.
