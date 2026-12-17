# Follow-ups

Filed by stories and reviews; each names the story or trigger that picks it up. Close one by noting the PR that did it. Numbers are never reused.

## Where the follow-ups are

Each follow-up is its own file in `development/backlog/followups/`, named `FU-<number>-<slug>.md` with the number padded to four digits. Its front matter holds `id`, `picked_up_by` and `status`; its body is the follow-up. Close one by editing its `status`. A follow-up a release needs names it with `release: <story id>`; it must be closed, or waived by Stephen (`status: "waived: Stephen <date>, <reason>"`), before that story's production approval (D-371). Print them with `development/scripts/numbers.sh index followups` (`--open` for open ones, `--release [<ID>]` for those tied to a release). A new follow-up gets its number from the ledger (`numbers.sh claim FU --for <ID>`); the backlog lint refuses a table row in this file (PLAT-0011).
