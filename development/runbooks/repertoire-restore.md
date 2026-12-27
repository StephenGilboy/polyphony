# Runbook: restoring Repertoire's library

Repertoire keeps its Lessons, Proposals and curation log in one D1 database per environment (`polyphony-repertoire-staging`, `polyphony-repertoire-production`). Until OPS-0005 adds backups and its restore runbook, the restore path is D1 Time Travel: Cloudflare keeps a point-in-time history of every D1 database, and a restore rewinds the database in place to a past minute (REP-0007). OPS-0005 folds this page into its own.

Every step here is the Owner's (D-20, D-47). Agents never run it; an agent helping reads, finds the time to rewind to, and tells the Owner what to run.

## Before you restore

- **The window.** Time Travel reaches back 30 days on the Workers Paid plan and 7 days on the Free plan. A time older than that can't be restored. The nightly copies can't be put back yet ([Restoring](restore.md)).
- **It rewinds everything.** The whole database goes back: every Lesson, Proposal, Audience change and curation log row written after that time is gone, not only the bad one. Note what you approved or imported since then, so you can import it again.
- **It is in place.** Queries running at that moment are cancelled with an error, so a Tool call may fail once. There is no copy or fork: you restore the live database itself.
- **Staging's seed comes back.** On staging, the next deploy writes the three sample Lessons again, whatever the restore did to them (see [Deploying](deploy.md#repertoire-on-staging-rep-0007)).

- **Deleted text comes back.** A Proposal turned down as `not_shareable` loses its text in the database at once (REP-0004). A restore to an earlier time brings the text back, and the Proposal may be open again. See below.

## What still holds a text turned down as `not_shareable`

Its text is gone from the live database, and no Tool can show it. Copies made before that remain for a time:

| Where | For how long |
| --- | --- |
| D1 Time Travel | up to 30 days (7 on the Free plan) |
| The nightly copies in Cloudflare, sealed to the recovery keys | 30 days, and never past 90 |
| The same copies at Backblaze, once an environment sends them there | 30 days and a day or two, and never past 90 |

Nothing of ours deletes them sooner, and production's copies at Backblaze can't be deleted early by anyone. If the text was a secret, such as a key, replace the secret. The client that proposed the text can also keep it in its own chat history, which Repertoire never sees.

## Find the time to rewind to

Pick a time just before the bad write, as a Unix time or an RFC 3339 time (for example `2026-12-22T10:00:00Z`). Ask the database for the bookmark at that time, which also checks the time is inside the window.

The commands below name production's database; on staging, use `polyphony-repertoire-staging` in its place.

Owner: from a clone of main, signed in to wrangler for Polyphony's account:

```sh
pnpm exec wrangler d1 time-travel info polyphony-repertoire-production --timestamp=2026-12-22T10:00:00Z
```

Run it without `--timestamp` to see the current bookmark. A bookmark can move on with no write from Repertoire, so a new bookmark alone doesn't prove the data changed.

## Restore

Owner: restore to that time:

```sh
pnpm exec wrangler d1 time-travel restore polyphony-repertoire-production --timestamp=2026-12-22T10:00:00Z
```

Or give `--bookmark=<bookmark>` from `info` instead of `--timestamp`. The output names the bookmark from before the restore: keep it, it is your undo.

## Undo a restore

Owner: restore to the bookmark the restore printed:

```sh
pnpm exec wrangler d1 time-travel restore polyphony-repertoire-production --bookmark=<the bookmark from before the restore>
```

## After a restore

- Call `repertoire.themes` and `repertoire.search` as the Owner in Claude Code and check the Lessons you expect are there, and the bad one is gone.
- On staging, the nightly live checks (`live-nightly`) run `repertoire.read-public` and `repertoire.search-lessons`, which find the seed only after the next deploy rewrites it.
- Turn down again, as `not_shareable`, each Proposal that you had turned down so after the restore time. `repertoire.proposals` lists them as open.
- If you restored to before migration 0003, deploy again the same day. The migration then runs once more, and empties the ones turned down before it. Until it has run, the Worker can't list or import Proposals.
- Import again anything approved since the restore time, as new Proposals.
- File a follow-up for what went wrong, so the cause is fixed and not only the data.
