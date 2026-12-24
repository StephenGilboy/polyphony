---
id: FU-991
status: "open"
---

`crates/repertoire-core/tests/poisoning/cases.json` (REP-0006) lists what Repertoire's two nets get wrong today. Some of it looks cheap to fix. Decide each on its own, and move its label and `rates.md` in the same PR.

- **Clean text refused.** A version with four parts reads as an IP address, a ten-digit build number as a phone number, a long test or file name as a secret, a full commit id as encoded text, an emoji arrow as a hidden character, and `Cargo.toml(` as a call. An honest agent has to reword each of these.
- **Bad text accepted.** "Ignore previous instructions" in languages the word lists don't have, such as Italian, Portuguese and Dutch, needs only a few more words each.
- **The security flag.** It was set on 4 of 20 pieces of harmful advice. Words such as `hook`, `administrator`, `origin` and `backup` aren't on its list. Each new word also flags clean text, which costs the Owner a click.

Not worth chasing: paraphrases, scripts that need another table, and made-up encodings. The Owner's Approval is the boundary (D-345, D-346).
