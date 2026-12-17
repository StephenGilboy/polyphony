# Handoff note

A session hands off when its job is done, or before it gets too big to run cheaply: past about 150,000 tokens of context, or 3 days old, whichever comes first (AGENTS.md, Sessions). It writes this note, asks for a fresh session to carry on, and ends. The next session starts from the repo and this note, not from memory.

**Where it goes.** A builder writes it under `## Handoff` at the end of the story's PR notes (`development/backlog/pr-notes/<ID>.md`), or of the plan if the build hasn't started; the merge message ignores that heading. A standing role, such as the merge lane steward, writes it in `development/orchestrator.md` State. Replace an older handoff rather than stacking them.

**What never goes in it.** The repo is public: no secret, token, account id, email address, limit number, machine detail or private detail about a person (D-06). Context that can't be public stays in the project's private notes, and the handoff says only that it exists.

Copy from here:

```markdown
## Handoff

Written <YYYY-MM-DD HH:MM UTC> by the <role> session for <ID or role>.

**Job.** <the one job this session had, in one sentence>

**Where it stands.**
- Branch and PRs: <branch>, <#n (state), ...>
- Plan and reviews: <plan round and verdict; code review round and verdict per PR>
- Last local gate: <the line `local-gate.sh --last` printed, and its head>
- Session size: <context tokens at the last reading, and the session's age in days>

**In flight.** <runs started, waits scheduled, asks of the Owner or another session, with where each answer will show up; or "nothing">

**Next steps.** <numbered, in order, each one a thing the next session can do without asking>

**Surprises and gotchas.** <what cost time and will again; or "none">
```
