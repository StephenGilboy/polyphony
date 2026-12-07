# Review instructions for Copilot

Polyphony is a personal MCP server: a gateway Worker (Cadence), an OAuth
server (Fermata), a home page and chat (Overture), and Motifs (plugin
Workers), with the contract and access rules in a Rust crate (Counterpoint)
compiled to WebAssembly. Read `README.md`, `GLOSSARY.md` and
`requirements/decisions.md` for the vocabulary and the decisions.

When reviewing a pull request:

- Review against `development/review/checklist.md`. Its items are the
  project's blocking rules; point to the item number when one is broken.
- For a story PR, the story (`development/backlog/stories/<ID>-*.md`), its
  approved plan (`development/backlog/plans/<ID>.md`) and its PR notes
  (`development/backlog/pr-notes/<ID>.md`) say what the change should do.
  Flag code that differs from the plan without a recorded reason.
- Look hardest at trust boundaries: claim signing and verification, Scopes,
  routing, tokens, anything an attacker controls. Walk
  `development/review/abuse-cases.md` for those.
- Access decisions live in Rust (`crates/counterpoint`), never in
  TypeScript. Domain code (`src/domain`) is pure; IO lives in `src/shell`.
- Flag any secret, email address, account id, limit number or personal
  detail in the diff. The repository is public.
- Flag a disabled lint, a skipped or weakened test, or an `#[allow]`.
- Prefer a few specific, actionable comments with file and line over
  general style advice. Formatting is the gate's job (`check.sh`).
