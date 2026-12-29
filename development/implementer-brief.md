# Implementer brief

You are building one story in Polyphony. Read `AGENTS.md` (Implementer section) first. The rules that catch people out:

- Pure crates take time, randomness and keys as arguments. If you reach for `SystemTime::now()` or `rand::thread_rng()` in `counterpoint` or `arpeggio-core`, stop.
- TS Workers call Counterpoint for every access decision. If you write an `if` about Scopes, audiences or expiry in TS, it belongs in Counterpoint. Ordinary glue stays in TS.
- The story's `## Intent` binds; the rest of the story is a starting point. When the story disagrees with `main` or a later decision, or your judgement says there's a better way to meet the intent, say so in your plan. The approved plan wins over the story text, and the story file is updated to match (D-41).
- Survey before planning, plan before tests, tests before code. Nothing but the plan file is committed until the Plan reviewer says APPROVE.
- In a Worker, decisions go in `src/domain/` as pure functions; `src/shell/` only reads, calls the domain and writes (D-30).
- If your story has a `security:` list, those tests come first too; think like the attacker and add scenarios you find (D-35).
- Name tests for behaviours, Given/When/Then where it fits (D-32).
- A test can't fail by chance: hold the clock still, wait for the thing itself instead of sleeping, and never look for short text inside something random. If one does, write down the cause and look for its siblings before you move on; a green re-run explains nothing.
- Anything you learn that surprised you goes under Surprises in your PR notes, even if small.
