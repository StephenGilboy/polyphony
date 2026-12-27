# Runbook: restoring data

What can be brought back today, store by store. Staging and production are copied every night, and a deploy stops when a store or a Worker was lost with its data ([below](#a-deploy-that-stops-on-lost-data)). Nothing loads a copy back yet: OPS-0005 is building a deploy that does. Until that ships, only Cloudflare's own history can bring data back, and it covers D1 only. Later parts of OPS-0005 finish this page.

Every step that changes data is the Owner's (D-20, D-47). An agent helping finds the time to go back to, and tells the Owner what to run.

| Store | A bad change | The store is gone |
| --- | --- | --- |
| Fermata's, Fugue's and Repertoire's D1 | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion |
| Fugue's R2 and Tonic's KV | No history: publish the text again | Nothing yet: the nightly copy has it, and every deploy waits until it can be loaded |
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

## A deploy that stops on lost data

Before its first migration, every deploy looks for a store or a Worker that was lost, and `production-plan` looks before you are asked to approve. The run is red with `lost data (OPS-0005)` or, from the dry run, `dry-run: refused:`, and names the component, the store and the newest copy that has the data. Nothing was migrated, no Worker was deployed and no key was made. It only reads, and it reads the copies only when something looks wrong.

**A Worker that is gone needs nothing from you.** When Fermata's, Fugue's or Tonic's Worker was deleted and its data is there, the deploy goes on: it says `the new one gets its old keys back, from the copy of ...`, and the new Worker gets the keys its data was written with. `production-plan` says the same before you approve. The keys are the ones in that copy, so a key that was replaced since comes back as it was. While this runs, the component's storage holds a restore marker, and its nightly copy fails with an undeclared table or key; if the deploy stops half-way, run it again and it finishes from the same copy.

| The message says | What was lost | What to do |
| --- | --- | --- |
| `d1 store is lost` | a database | undelete it within 7 days, [below](#a-deleted-database) |
| `posts store is lost`, `profile store is lost` | Fugue's bucket or Tonic's KV | nothing brings it back yet, and every deploy to that environment waits until OPS-0005's PR 6c. No copy is kept past 90 days, so ask an agent the same day |
| `store has lost index/current` or `pages/index/current` | the list of Fugue's published Posts or Pages, though something else is in its bucket: often a first Page published after the bucket was lost | **every deploy to that environment waits until OPS-0005's PR 8, not until 6c**, because no deploy may write over a bucket with something in it. Don't empty the bucket to get past it. Ask an agent the same day |
| `Worker is gone while its data is there` | the Worker, and with it the keys its data needs, and this time the copy can't give them back; the message says why | don't make the Worker by hand: it would get new keys. `sealed to no recovery key` means the job's own key is no good ([bootstrap](bootstrap.md#the-recovery-keys)). `another ... store` means the data isn't the data the copy was made of: ask an agent |
| `its restore marker ...`, `its restore can't go on` or `stopped while its data was being loaded` | nothing new: an earlier restore isn't finished, and this run can't finish it safely | don't remove the marker by hand: without it the next deploy would make new keys. Ask an agent |
| `there is no copy to compare it with` | perhaps nothing: a store is empty or a Worker is missing, in a component that has had good copies, and none can be checked | the daily check below says why. Repair the copies first, or find out who removed them |
| `the check for lost data failed`, or an error from Cloudflare's API | nothing is known to be lost: Cloudflare couldn't be asked | run the job again; a refusal (401 or 403) needs the token looked at ([bootstrap](bootstrap.md)) |

A store that is empty but is the same one its copies name was emptied, not lost. The deploy says so, leaves it alone and goes on. Fermata's client registrations and its safety log never stop a deploy.

## A deleted database

Act the same day: after 7 days Cloudflare refuses.

- **Production:** a deploy stops before it applies anything, so nothing is in the way. Undelete the database, then run the deploy again.
- **Staging, or production once an apply has run since:** the apply has already made a new, empty database with the same name, and Cloudflare then asks for another name for the one that comes back. Ask an agent before you undelete: the config has to point to the right one afterwards.

Owner: undelete it with Cloudflare's D1 undelete API (https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/undelete/). Nothing in this repo does it yet.

If the Worker is gone too, undelete the database first. The next deploy then gives the new Worker its old keys, as above.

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
| `<store>-is-empty-but-had-data-in...` | the store looks lost; no copy made since counts | start with the sections above. If the store was emptied and not lost, a deploy goes on and only names it, so don't wait for a red run |
| `posts-lost-an-index-it-once-had` | Fugue's bucket no longer has the list of its published Posts or Pages, though its database says there was one, so there is no copy of Fugue tonight and the older ones stay | the same day: a deploy stops on it too, [above](#a-deploy-that-stops-on-lost-data) |
| `...-undeclared-key...`, `...-undeclared-table...` | the component stores something its declaration doesn't know | add it to its `src/shell/backup.ts`. Right after a rollback, look in [Deploying](deploy.md) first: older code doesn't know a table that a newer migration made |
| `all:the-bucket-could-not-be-read`, `all:the-backup-verifying-keys-cant` | tonight's copies were made but not checked, and nothing old was removed | one night of the first needs nothing, and the same again the next night needs an agent. The second needs `POLYPHONY_BACKUP_VERIFYING_KEYS` repaired (`bootstrap.md`, "The recovery keys"), then a deploy of that environment: only a deploy gives the Worker the repaired keys |
| `...-was-altered`, `the-indexs-signature-is-wrong`, `the-index-is-signed-by-a-key...` | what is in the bucket isn't what the component signed: someone may have changed a copy, or a key was replaced without a deploy | not one to wait on. Don't restore from that night. Unless the keys were just repaired, treat it as [a leaked Cloudflare token](incidents/leaked-cloudflare-or-github-token.md) and ask an agent the same day |
| `<component>:copies-could-not-be-judged` | that component's copies couldn't be read back; nothing of its was removed | the same again the next night needs an agent |
| `all:old-sets-could-not-be-removed` | tonight's copies are good, and sets past 30 days stay for now | the same again the next night: compare the bucket's lock with the 30 days (the bucket still deletes everything at 90) |
| `<component>:outside-store-took-too-long` | Backblaze was so slow that its six minutes of the night ran out | the same as the next row |
| `<component>:outside-...` | tonight's copy is good in Cloudflare and isn't at Backblaze | one night needs nothing; the same again the next night, see below |
| `all:outside-key-...` | the Worker's Backblaze key is missing, wrong or was replaced | deploy that environment; if it comes back, make new keys, below |
| `<component>:outside-store-is-over-its-limit` | the storage cap on the Backblaze account was reached. Copies already there stay, and no new one is taken until the cap is raised | act the same day: look at what fills the bucket before raising it, because someone with the Worker's key may be adding files, below |
| `all:outside-store-did-not-answer`, `all:outside-store-could-not-be`, `all:outside-sets-could-not-be-let-go` | Backblaze was down or refused, and nothing old was removed in either place | the same again the next night needs an agent |
| anything else | that component has no copy tonight | one night alone needs nothing; the same again the next night needs an agent |

A line whose `outcome` is `error`, with only an error's class, means the Worker broke in a way no step expects: the problems before it were still logged, but there may be no `night_done`. It needs an agent.

### The daily check

A night that never runs logs nothing, so a job outside Cloudflare looks too: `copies` in the `drift` workflow, every day at 10:23 UTC, in both environments. It reads the bucket with the read-only token, checks each index's signature and reads the newest copy whole. It is red on every day that:

- a component's newest usable copy is over two days old, which is two nights missed, whatever the reason;
- a newer copy was altered, isn't signed by its component, or found a store empty that had data;
- the newest copy left a store out as too large, or a store holds less than half the rows it had in a copy of the three days before (so a sharp shrink is red for three days);
- the copies or the `backup` Worker are gone from an environment that has started;
- a component has no good copy at Backblaze from the last two days: one that Cloudflare also holds, signed and usable, with every file the same there and locked;
- a newer one there has its index but isn't whole, the same or locked;
- Backblaze has a file that Cloudflare doesn't. Unless copies were just lost from Cloudflare, someone else is adding files: make new keys, below;
- it couldn't read the copies at all, in either place.

It names every component with a problem, not only the first. The table above says what to do; run the job again by hand (Actions, `drift`, "Run workflow") once it is fixed.

**Which components have started** is the list `nightly` in `development/scripts/backup/started.json`, for each environment. It is in the repository because whoever deletes the Worker and its bucket would delete any proof kept at Cloudflare. A listed component with nothing there has lost everything: the job is red, and a deploy that finds its store empty stops instead of taking it for a first install. An environment with nothing listed and nothing there yet is skipped, and the job says so. A component joins the list after its first good night: from two days after the `backup` Worker is first deployed, the job is red until each component with a good copy is on it, by name. A new installation starts with empty lists.

**The copies at Backblaze have a list of their own** in that file, `backblaze`, with the same two rules. After the setup, the first copies there have a week to arrive. Two days after the setup, once they are good, the job is red until the environment is on the list. From then on nothing at Backblaze, and no `--rotate`, can make it look new.

**If the check itself stops**, nothing goes red. GitHub emails a failed scheduled run to whoever last changed the workflow's schedule, and only if their Actions notifications are on. It switches a public repository's schedules off after 60 days without activity, and may skip a run when it is busy. So look at Actions, `drift`, now and then: there should be a `copies` run every day.

A failed night never removes an older copy of that component.

**Staging's copies from before 2026-12-23's key replacement** (OPS-0010, D-437) aren't accepted, because they are signed under the older root. They stay in the bucket, open only with the Owner's older staging key, and go within 90 days by themselves.

### The copy at Backblaze

The bucket in Cloudflare is out of reach of every Worker's mistakes, but not of whoever holds the Cloudflare account or one of its deploy tokens. So the same sealed files also go to a private Backblaze B2 bucket in the Owner's own account, one for each environment, under the same names (D-399). Backblaze has no key that opens them.

- **Nobody can delete a file there early**, the account's owner included: 30 days in production, 1 on staging. Backblaze has no way round that lock short of closing the account.
- **Old copies go together.** When a set is let go in Cloudflare, the Worker hides it at Backblaze, and Backblaze deletes it a day or two later. Whatever happens, a rule there deletes everything within 90 days.
- **A spending cap bounds what a stolen key can cost.** Backblaze sets none by default. Junk that someone adds with the Worker's key is locked like our own files, so for 30 days in production not even the Owner can delete it, and it is paid for until then. Only the cap and `--rotate` limit the bill. A cap that junk has filled also refuses the good copies: the night logs `outside-store-is-over-its-limit`, and the daily check is red after two days. The copies in Cloudflare carry on.
- **Three keys for each environment**, each for its one bucket: the Worker's adds and hides files; the daily check's (in `drift`) sees names, sizes and locks; and one that reads, for a restore, which no job uses yet.

**Setting it up**, once, by the Owner, on their own machine with `gh` signed in as admin:

1. On Backblaze, open Caps & Alerts under B2 Cloud Storage, choose Edit Caps, clear "No Cap" for storage, enter a daily amount in dollars with room above what the copies need, and choose Update Caps. Then edit the storage alert on the same page and keep the box beside your email address ticked: Backblaze emails at 75% and 100% of the cap. A change can take ten minutes. Leave the other caps as they are: a cap on downloads or transactions could stop a restore or the daily check.
2. Open Application Keys and choose Generate New Master Application Key. Leave the page open: it shows the key once.
3. Run `development/scripts/backup/outside-store.sh`. It asks for the keyID, then the applicationKey, and shows neither. It makes both buckets and all six keys, tries each key, stores them in GitHub and ends with `done`.
4. On the same page, generate a new master key again and close the page without saving it. That stops the one you used from working.
5. Deploy each environment. The deploy gives the Worker its key.

Running it again changes nothing that is in place. If it stops part-way, it says so and gives the command to finish. A plain run looks only at whether GitHub has a secret of each name, not whether the keys work.

**New keys**, after a leak or when the Worker's key is refused: do steps 2 to 5 with `outside-store.sh --rotate`, which replaces all six and deletes the old ones. If it says `STOPPED PART-WAY`, older keys may still work: run it again with `--rotate`, not without, until it ends with `done`. Meanwhile the daily check is red, because the first things it takes away are that check's keys, staging's and then production's. An environment whose key GitHub refused to take away isn't red for it. Every old key still works at Backblaze then. Until each environment's next deploy, its nightly copies stay in Cloudflare only and `all:outside-key-was-refused` is logged. A leaked key opens no copy, because the files are sealed. The Worker's could hide copies, which stay there until their lock ends, and add junk, which is locked too (see the cap above). Neither can be undone at Backblaze, but new keys stop it.

## Opening a copy by hand

To prove that a whole night's copies open and make a working site, use [the restore drill](restore-drill.md) instead: it loads them into a scratch site on one machine. These steps are for a single part.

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
