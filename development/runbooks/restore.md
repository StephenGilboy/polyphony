# Runbook: restoring data

What can be brought back today, store by store. OPS-0005 is building nightly copies and a deploy that restores a lost store by itself. Staging is copied every night, and production from its first night after OPS-0005's PR 4 is deployed there, but nothing restores a copy yet. Until that ships, only Cloudflare's own history can bring data back, and it covers D1 only. Later parts of OPS-0005 finish this page.

Every step that changes data is the Owner's (D-20, D-47). An agent helping finds the time to go back to, and tells the Owner what to run.

| Store | A bad change | The store is gone |
| --- | --- | --- |
| Fermata's, Fugue's and Repertoire's D1 | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion |
| Fugue's R2 and Tonic's KV | No history: publish the text again | Nothing yet |
| Fermata's KV (client registrations) | No history: people reconnect, which registers their client again | The same |
| Fermata's R2 (the safety log) | Its entries are only added, and go after 90 days | Nothing to put back: the hourly run writes again what the database still holds. Old Forget me entries are lost |

## A bad change in D1

The steps, and how to undo them, are in [restoring Repertoire's library](repertoire-restore.md). They are the same for the other databases: use `polyphony-fermata-production` or `polyphony-fugue-production` in place of Repertoire's name.

Two things differ:

- **Fermata.** Going back also undoes any Lockdown, Forget me, new authenticator and spent backup code since that time. Straight afterwards, press Lockdown, forget again anyone who asked in between, and make new backup codes. Fermata's safety log says what happened in between, by time and SubjectId: the objects under `log/` in the bucket `polyphony-fermata-<environment>`. If the authenticator changed in between, reset it with [the bootstrap](bootstrap.md).
- **Fugue.** Its R2 bucket stays as it is, so the search and the drafts go back while the published Posts don't.

## A deleted database

Act the same day: after 7 days Cloudflare refuses. Don't deploy first, because a deploy would make a new, empty database.

Owner: undelete it with Cloudflare's D1 undelete API (https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/undelete/). Nothing in this repo does it yet.

If the Worker is gone too, stop and ask before deploying: the deploy would make new keys, and data signed or sealed with the old ones can't be used with them.

## The nightly copies

Every night at 08:41 UTC, each environment's `backup` Worker asks Fermata, Fugue, Repertoire and Tonic for a sealed copy of their data and puts each in the bucket `polyphony-backup-<environment>`, under `sets/<time>/<component>/`. A copy counts only once its signed `index.json` is there, which comes last. A component that fails is tried again after 75 seconds, as a set of its own. Each good copy then goes to Backblaze too, below.

The Worker logs one `night_done` line, whose `count` is how many components were copied. Each problem is a `copy_problem` line of its own at error level, which the [Worker errors](alerts.md#worker-errors) alert emails the first time. While that issue is open Cloudflare may stay quiet about the next one, so the daily check below is what keeps saying it. Each is logged as it is found, so a later one never hides it. Its `reason` is `<component>:<what>`, or `all:<what>` for the night as a whole:

| `reason` ends with | What it means | What to do |
| --- | --- | --- |
| `<store>-too-large-to-copy...` | a store has passed what one read can hold, so the component isn't copied any more | needs a change to the copy: open a follow-up the same day |
| `over-half-the-size-limit` | the copy is good, and the store is getting there | open a follow-up |
| `clients-left-out-as-too-large` | the copy is good, without Fermata's client registrations; someone may be filling them | see [spam or a flood](incidents/flood-on-antiphon-or-fugue.md); after a restore, people connect again |
| `safety-left-out-as-too-large` | the copy is good, without Fermata's safety log; a restore never uses the log from a copy, so nothing is lost | very many people pressing Forget me, or someone making them: the same page |
| `<store>-shrank-sharply` | the copy is good, but the store lost over half its rows since the last one | find out why before the older copies go, 30 days on |
| `<store>-is-empty-but-had-data-in...` | the store looks lost; no copy made since counts | don't deploy; start with the sections above |
| `...-undeclared-key...`, `...-undeclared-table...` | the component stores something its declaration doesn't know | add it to its `src/shell/backup.ts` |
| `all:the-bucket-could-not-be-read`, `all:the-backup-verifying-keys-cant` | tonight's copies were made but not checked, and nothing old was removed | one night of the first needs nothing, and the same again the next night needs an agent. The second needs `POLYPHONY_BACKUP_VERIFYING_KEYS` repaired (`bootstrap.md`, "The recovery keys"), then a deploy of that environment: only a deploy gives the Worker the repaired keys |
| `...-was-altered`, `the-indexs-signature-is-wrong`, `the-index-is-signed-by-a-key...` | what is in the bucket isn't what the component signed: someone may have changed a copy, or a key was replaced without a deploy | not one to wait on. Don't restore from that night. Unless the keys were just repaired, treat it as [a leaked Cloudflare token](incidents/leaked-cloudflare-or-github-token.md) and ask an agent the same day |
| `<component>:copies-could-not-be-judged` | that component's copies couldn't be read back; nothing of its was removed | the same again the next night needs an agent |
| `all:old-sets-could-not-be-removed` | tonight's copies are good, and sets past 30 days stay for now | the same again the next night: compare the bucket's lock with the 30 days (the bucket still deletes everything at 90) |
| `<component>:outside-...` | tonight's copy is good in Cloudflare and isn't at Backblaze | one night needs nothing; the same again the next night, see below |
| `all:outside-key-...` | the Worker's Backblaze key is missing, wrong or was replaced | deploy that environment; if it comes back, make new keys, below |
| `all:outside-store-is-over-its-limit`, `<component>:outside-store-is-over-its-limit` | a cap set on the Backblaze account stopped it | Owner: raise it on Backblaze's Caps & Alerts page |
| `all:outside-store-did-not-answer`, `all:outside-store-could-not-be-opened`, `all:outside-sets-could-not-be-let-go` | Backblaze was down or refused, and nothing old was removed in either place | the same again the next night needs an agent |
| anything else | that component has no copy tonight | one night alone needs nothing; the same again the next night needs an agent |

A line whose `outcome` is `error`, with only an error's class, means the Worker broke in a way no step expects: the problems before it were still logged, but there may be no `night_done`. It needs an agent.

### The daily check

A night that never runs logs nothing, so a job outside Cloudflare looks too: `copies` in the `drift` workflow, every day at 10:23 UTC, in both environments. It reads the bucket with the read-only token, checks each index's signature and reads the newest copy whole. It is red, and GitHub emails it, on every day that:

- a component's newest usable copy is over two days old, which is two nights missed, whatever the reason;
- a newer copy was altered, isn't signed by its component, or found a store empty that had data;
- the newest copy left a store out as too large, or a store lost over half its rows since the copy before;
- the newest copy of a component at Backblaze is over two days old, isn't whole there or isn't locked;
- it couldn't read the copies at all, in either place.

It names every component with a problem, not only the first. The table above says what to do; run the job again by hand (Actions, `drift`, "Run workflow") once it is fixed. An environment whose first copies aren't due yet is skipped, and the job says so. After the setup at Backblaze the first copies there have a week to arrive.

A failed night never removes an older copy of that component.

### The copy at Backblaze

**Staging only for now.** Production's bucket and keys are set up, but its copies stay in Cloudflare until they are sealed to post-quantum recovery keys (FU-904): a copy at Backblaze can't be sealed again for 30 days. The daily check says so each day.

The bucket in Cloudflare is out of reach of every Worker's mistakes, but not of whoever holds the Cloudflare account or one of its deploy tokens. So the same sealed files also go to a private Backblaze B2 bucket in the Owner's own account, one for each environment, under the same names (D-399). Backblaze has no key that opens them.

- **Nobody can delete a file there early**, the account's owner included: 30 days in production, 1 on staging. Backblaze has no way round that lock short of closing the account.
- **Old copies go together.** When a set is let go in Cloudflare, the Worker hides it at Backblaze, and Backblaze deletes it a day or two later. Whatever happens, a rule there deletes everything within 90 days.
- **Three keys for each environment**, each for its one bucket: the Worker's adds and hides files; the daily check's (in `drift`) sees names, sizes and locks; and one that reads, for a restore, which no job uses yet.

**Setting it up**, once, by the Owner, on their own machine with `gh` signed in as admin:

1. On Backblaze, open App Keys and generate a new master application key. Leave the page open: it shows the key once.
2. Run `development/scripts/backup/outside-store.sh`. It asks for the keyID, then the applicationKey, and shows neither. It makes both buckets and all six keys, tries each key, stores them in GitHub and ends with `done`.
3. On the same page, generate a new master key again and close the page without saving it. That stops the one you used from working.
4. Deploy each environment. The deploy gives the Worker its key.

Running it again changes nothing that is in place. If it stops part-way, run it again.

**New keys**, after a leak or when the Worker's key is refused: do the same steps with `outside-store.sh --rotate`, which replaces all six and deletes the old ones. Until each environment's next deploy, its nightly copies stay in Cloudflare only and `all:outside-key-was-refused` is logged. A leaked key opens no copy, because the files are sealed. The Worker's could add junk files, which cost storage until they are deleted.
