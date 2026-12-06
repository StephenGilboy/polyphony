# Implementer brief

You are building one story in Polyphony. Read `AGENTS.md` (Implementer section) first. The rules that catch people out:

- Pure crates take time, randomness and keys as arguments. If you reach for `SystemTime::now()` or `rand::thread_rng()` in `counterpoint` or `job-ranker-core`, stop.
- TS Workers call Counterpoint for every access decision. If you write an `if` about Scopes, audiences or expiry in TS, it belongs in Counterpoint. Ordinary glue stays in TS.
- When the story's Interface section and your judgement disagree, the story wins; note the disagreement in PR notes.
- In a Worker, decisions go in `src/domain/` as pure functions; `src/shell/` only reads, calls the domain and writes (D-30).
- If your story has a `security:` list, those tests come first too; think like the attacker and add scenarios you find (D-35).
- Name tests for behaviours, Given/When/Then where it fits (D-32).
- Anything you learn that surprised you goes under Surprises in your PR notes, even if small.
