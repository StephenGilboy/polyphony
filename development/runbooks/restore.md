# Runbook: restoring data

What can be brought back today, store by store. OPS-0005 is building nightly copies and a deploy that restores a lost store by itself. Staging is copied every night, and production from its first night after OPS-0005's PR 4 is deployed there, but nothing restores a copy yet. Until that ships, only Cloudflare's own history can bring data back, and it covers D1 only. Later parts of OPS-0005 finish this page.

Every step that changes data is the Owner's (D-20, D-47). An agent helping finds the time to go back to, and tells the Owner what to run.

| Store | A bad change | The store is gone |
| --- | --- | --- |
| Fermata's, Fugue's and Repertoire's D1 | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion |
| Fugue's R2 and Tonic's KV | No history: publish the text again | Nothing yet |
| Antiphon's D1 (Messages, Marks, Vocabulary) | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion. After that, Messages and Marks can't be recovered |
| Fermata's KV (client registrations) | No history: people reconnect, which registers their client again | The same |
| Fermata's R2 (the safety log) | Its entries are only added, and go after 90 days | Nothing to put back: the hourly run writes again what the database still holds. Old Forget me entries are lost |

## A bad change in D1

The steps, and how to undo them, are in [restoring Repertoire's library](repertoire-restore.md). They are the same for the other databases: use `polyphony-fermata-production` or `polyphony-fugue-production` in place of Repertoire's name.

Three things differ:

- **Fermata.** Going back also undoes any Lockdown, Forget me, new authenticator and spent backup code since that time. Straight afterwards, turn Lockdown on [from the terminal](lockdown.md#from-the-terminal), which needs no code, forget again anyone who asked in between, and make new backup codes. Fermata's safety log says what happened in between, by time and SubjectId: the objects under `log/` in the bucket `polyphony-fermata-<environment>`. If the authenticator changed in between, reset it with [the bootstrap](bootstrap.md).
- **Fugue.** Its R2 bucket stays as it is, so the search and the drafts go back while the published Posts don't.
- **Antiphon.** Its database is `polyphony-antiphon-production`. Going back brings back Messages deleted since that time, people erased since, and Marks as they were then, so someone blocked since is no longer blocked. In this order:
  1. End the Owner's own Grants on the Grants page. That closes the inbox to every agent.
  2. Repeat every Forget me since that time, together with Fermata's. Until FU-093 is built no Forget me reaches Antiphon, so today there is nothing to repeat here.
  3. Connect again, and check the Marks with `antiphon.senders`.

  Messages past their date need no step: no Tool shows them, and the next daily run deletes them ([the retention run](retention.md#antiphons-daily-purge)).

## A deleted database

Act the same day: after 7 days Cloudflare refuses. Don't deploy first, because a deploy would make a new, empty database.

Owner: undelete it with Cloudflare's D1 undelete API (https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/undelete/). Nothing in this repo does it yet.

If the Worker is gone too, stop and ask before deploying: the deploy would make new keys, and data signed or sealed with the old ones can't be used with them.

## The nightly copies

Every night at 08:41 UTC, each environment's `backup` Worker asks Fermata, Fugue, Repertoire and Tonic for a sealed copy of their data and puts each in the bucket `polyphony-backup-<environment>`, under `sets/<time>/<component>/`. A copy counts only once its signed `index.json` is there, which comes last. A component that fails is tried again after 75 seconds, as a set of its own.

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
| anything else | that component has no copy tonight | one night alone needs nothing; the same again the next night needs an agent |

A line whose `outcome` is `error`, with only an error's class, means the Worker broke in a way no step expects: the problems before it were still logged, but there may be no `night_done`. It needs an agent.

### The daily check

A night that never runs logs nothing, so a job outside Cloudflare looks too: `copies` in the `drift` workflow, every day at 10:23 UTC, in both environments. It reads the bucket with the read-only token, checks each index's signature and reads the newest copy whole. It is red on every day that:

- a component's newest usable copy is over two days old, which is two nights missed, whatever the reason;
- a newer copy was altered, isn't signed by its component, or found a store empty that had data;
- the newest copy left a store out as too large, or a store holds less than half the rows it had in a copy of the three days before (so a sharp shrink is red for three days);
- the copies or the `backup` Worker are gone from an environment that has started;
- it couldn't read the copies at all.

It names every component with a problem, not only the first. The table above says what to do; run the job again by hand (Actions, `drift`, "Run workflow") once it is fixed.

**Which environments have started** is the list in `development/scripts/backup/started.json`. It is in the repository because whoever deletes the Worker and its bucket would delete any proof kept at Cloudflare. A listed environment with nothing there has lost everything, and is red. One that isn't listed and has nothing yet is skipped, and the job says so. Production joins the list after its first good night: two days after its `backup` Worker is first deployed, the job is red until it is on it. A new installation starts with an empty list.

**If the check itself stops**, nothing goes red. GitHub emails a failed scheduled run to whoever last changed the workflow's schedule, and only if their Actions notifications are on. It switches a public repository's schedules off after 60 days without activity, and may skip a run when it is busy. So look at Actions, `drift`, now and then: there should be a `copies` run every day.

A failed night never removes an older copy of that component.

**Staging's copies from before 2026-12-23's key replacement** (OPS-0010, D-437) aren't accepted, because they are signed under the older root. They stay in the bucket, open only with the Owner's older staging key, and go within 90 days by themselves.

## Opening a copy by hand

A part is sealed in the age format, version 1, to recipients of the kind `mlkem768x25519` (https://c2sp.org/age). Any program that implements it will do; these steps use the standard tool, [age](https://age-encryption.org), 1.3.0 or later. Older versions refuse the key.

1. **Get a part.** In Cloudflare's dashboard, look in the bucket `polyphony-backup-<env>`, under `sets/<time>/<component>/`, for the part's name (`<number>-<store>.age`). Then, from `edge/workers/backup`, signed in with your own wrangler:

   ```sh
   pnpm exec wrangler r2 object get "polyphony-backup-staging/sets/<time>/<component>/<number>-<store>.age" --remote --file part.age
   ```

   Without `--remote`, wrangler reads local storage and finds nothing.
2. **See what it is sealed to.** This needs no key:

   ```sh
   age-inspect --json part.age
   ```

   It must show `"postquantum": "yes"` and, under `stanza_types`, exactly two `mlkem768x25519` and nothing else.
3. **Open it.** The Owner's step. It asks for the saved key without showing it, and the key is never in a file or in the shell's history:

   ```sh
   printf 'Recovery key: '; read -rs KEY; echo; printf '%s\n' "$KEY" | age -d -i - -o part.json part.age; unset KEY
   ```

   Keep it on one line: as two, some terminals take the second line for the key, and the key then lands on the command line.

   `part.json` is personal data in the clear, so delete it when you are done. If the copy was made before the keys were replaced, use the older key, and the header shows `X25519` instead.
