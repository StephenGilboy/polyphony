# Runbook: restoring data

What can be brought back today, store by store. Staging and production are copied every night. When a store or a Worker was lost, the next deploy puts it back from the newest good copy ([below](#a-deploy-that-finds-lost-data)), and fetches that copy from Backblaze first when Cloudflare has none ([how](#when-only-backblaze-has-a-copy)). After Fermata's database came back, the Owner has [a few steps of their own](#after-fermatas-database-came-back). A copy is up to a day old, and Cloudflare's undelete of a database loses nothing, so for a database try that first. Later parts of OPS-0005 finish this page.

Every step that changes data is the Owner's (D-20, D-47). An agent helping finds the time to go back to, and tells the Owner what to run.

| Store | A bad change | The store is gone |
| --- | --- | --- |
| Fugue's and Repertoire's D1 | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion; otherwise the next deploy loads the nightly copy |
| Fermata's D1 | D1 Time Travel, in place, within 30 days | The same. After a load, everyone connects again, and the Owner has [steps to take](#after-fermatas-database-came-back) |
| Fugue's R2 and Tonic's KV | No history: publish the text again | The next deploy loads the nightly copy |
| Antiphon's D1 (Messages, Marks, Vocabulary) | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion. After that, Messages and Marks can't be recovered |
| Fermata's KV (client registrations) | No history: people reconnect, which registers their client again | The next deploy loads the nightly copy if it can, and goes on without it if it can't. Everyone signs in again either way |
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

## A deploy that finds lost data

Before its first migration, every deploy looks for a store or a Worker that was lost, and `production-plan` looks before you are asked to approve. It reads the copies only when something looks wrong. What a copy can bring back, the same run puts back, on staging without asking and in production after your usual approval. What it can't stops the run.

**Read these lines before you approve production.** They are in the `production-plan` job's log, after `dry-run:`:

- `its d1 store is lost: ...; 40 rows come back from the copy of 2026-12-27 08:41 UTC (20261227T084136Z). What was written since is lost`: approving loads that copy. Everything written after its time is gone for good. If the database was deleted less than 7 days ago, don't approve: [undelete it](#a-deleted-database) first, which loses nothing.
- `its posts store is lost`, `its profile store is lost`: the same for Fugue's bucket and Tonic's KV. There is no undelete, so approve.
- `newer ones passed over`: the copy is older than last night's, and the line says why.
- `published after that copy, still served, and without its draft and history: <slugs>`: only Fugue's database was lost. Those Posts stay on the site. To change one, draft it again from its published text.
- `what its safety log says happened since the copy is done again`: Fermata's database is among what was lost. Approving also ends every connection anyone has and turns Lockdown on: nobody can connect and the chat is closed until you [turn it off](#turning-lockdown-off-after-a-restore). There may be [more steps for you](#after-fermatas-database-came-back) before that.
- `the new one gets its old keys back`: a Worker is gone. It gets the keys its data was written with.
- `own keys go back to the ones in that copy`: the Worker is still there, and its keys are replaced by the copy's all the same, because the data that comes back was written with those. If one of them was replaced since because it leaked, replace it again afterwards.

- `no copy in Cloudflare can be used, so once approved the production job looks for one at Backblaze`: approving loads nothing yet. [Two approvals](#when-only-backblaze-has-a-copy), below.
- `that copy was put in the bucket on ..., well after its own night: it came from Backblaze, unless someone else put it there`: it stands under the line that names the copy. It is right after a run that brought one. If no run did, don't approve, and ask an agent who put it there.

**Production loads only the copy these lines name.** `production-plan` never holds the recovery key, so it can't open the copy: it checks that every part is what was signed, and names an older one if it isn't. The production job opens the copy before it changes anything. If it can't use that one, or finds a loss in a component the plan named no copy for, it stops before the first apply and loads nothing older by itself. Two cases go on. When only Fermata's client registrations were lost and the copy can't give them after all, they stay empty: the job's log says so once, later plans don't, and people connect their clients again. And when a component the plan named a copy for lost its Worker too since then, the new one gets its old keys, from that same copy. Staging, where nobody approves, does take the next older copy.

**To go on after such a stop,** run the deploy workflow again. If the new plan names the same copy and the job stops again, the copy itself is no good, and going back further is your choice, since it loses more:

1. For a database, [undelete it](#a-deleted-database) instead if it is less than 7 days old.
2. Otherwise ask an agent for a pull request that adds the copy to `development/scripts/backup/passed-over.json`, under `production` and the component, by its id. Copy the id from the message that stopped the job, where it stands in brackets after the copy's time; don't make it from the time, which has no seconds: `{ "staging": {}, "production": { "motif-tonic": ["20261227T084136Z"] } }`. The merge is yours.
3. The next plan names the copy before it. Read its time, and approve if that is right. If it stops with `which is the id of none of its copies`, the id in the list is mistyped: put it right the same way.

This is for a stop before anything was written. A restore that has begun goes on from its own copy only, and one that is listed then stops it (`its restore marker names ...`): ask an agent.

### When only Backblaze has a copy

If no copy in Cloudflare's bucket can be used, because the copies went with the store or each is altered or incomplete, the deploy looks at [Backblaze](#the-copy-at-backblaze). It takes the newest copy there that its component signed, that is whole and that opens, and puts it into Cloudflare's bucket. It goes through every version of a file, also hidden ones, so whatever someone added or hid there with a stolen key changes nothing. When Cloudflare has a usable copy, or nothing was lost, Backblaze isn't asked.

**On staging** the same run then loads it.

**In production it takes two approvals,** because the plan holds no key to Backblaze and can't say which copy is there:

1. The first plan says `once approved the production job looks for one at Backblaze`. Approving that lets the job fetch the copy, and nothing else, unless the plan also says `that bucket is gone too`, below. If the store is a database deleted less than 7 days ago, [undelete it](#a-deleted-database) instead.
2. The job then stops, red, with `was brought from Backblaze into Cloudflare's bucket, as approved, and nothing was loaded`. That is how it should end. Nothing else was changed, for any component, unless the bucket was gone too. If the line goes on with `newer ones there passed over`, Backblaze has newer copies that can't be used, and the copy that was fetched loses more. `was altered`, `the index is malformed` and `the index is for another set` mean that someone may have tampered with them: ask an agent before you approve the next plan.
3. Run the deploy workflow again. This plan names the copy, with its time and its id, and says when it was put in the bucket. It can't read Backblaze, so whether there are newer ones stands only in the log of the run in step 2. Read the time, and approve if it is right: that loads it.

**If the bucket itself is gone too,** the first plan says `that bucket is gone too, so the job first applies the infrastructure plan`. That makes the bucket again, and also a new, empty store in place of each one that is gone, which is in the way of Cloudflare's undelete. So undelete every database deleted less than 7 days ago before you approve. A restore that stopped, and whose copy is gone from Cloudflare since, fetches that same copy and no other.

A copy that was brought back is locked like any other. If its night is over 30 days ago, the nightly run may log `old-sets-could-not-be-removed` until that lock ends. That needs nothing.

### What a restore does

It writes a restore marker into the component's own storage, loads the copy, reads it all back and compares it, and only then puts in the one key that makes it visible, migrates, and deploys the Worker. If it stops anywhere, run the deploy again: it goes on from the same copy. Before the data was compared, it empties the new database or KV and starts over; afterwards it never empties anything. Fugue's bucket is never emptied at all, so what its old Worker wrote meanwhile stays.

- **The keys come from that copy too,** whatever the Worker has now, so a key that was replaced since comes back as it was, and the line above says so. Only when Fermata's client registrations are all that was lost does its Worker keep the keys it has.
- **While the marker is there,** that component's nightly copy fails with an undeclared table or key.
- **Until the next good night, that component's copies name the old store.** If its Worker is lost as well before then, the deploy stops with `another ... store`. Ask an agent.

### After Fermata's database came back

A copy of the sign-in database is too old to know what was ended since. So before Fermata's Worker is deployed, the run does one more step, from the [safety log](../../GLOSSARY.md#recovery), which Fermata keeps outside its database:

- whoever used Forget me since the copy is removed again;
- an authenticator that was changed since stops working, and so does the starting secret, so nobody can use a stolen one again;
- if backup codes were made or used since, none of the copy's work;
- Lockdown is turned on, which ends every connection made before. It stays on until you turn it off, because the log may not have had time to record a press just before the loss.

If the log was lost too, or can't tell, the run takes the worst as true: the authenticator and every backup code stop working.

**The end of the job's log says what is left for you.** Do what it names from this table, and turn Lockdown off last. Everyone else only has to connect again once it is off.

| The log says | Do this |
| --- | --- |
| `Lockdown was turned on, and stays on until the Owner turns it off`, and no more | [turn it off](#turning-lockdown-off-after-a-restore), unless you had pressed it yourself and still need it |
| `the authenticator was changed since the copy` | wait until the deploy is done, run the bootstrap with `--rotate owner-totp` (staging: `owner-totp-staging`), and deploy that environment again ([bootstrap](bootstrap.md#the-owners-authenticator-re-enrol-first-reset-last-fer-0012-d-374)). Until then no code works, a backup code neither. If the line says that the backup codes stopped too, make a new set afterwards |
| `backup codes were made or used since the copy` | sign in to the Grants page with your authenticator and make a new set |
| `its safety log can't tell what else changed since the copy` | in this order: the reset, as above; new backup codes; then turn Lockdown off |

**If the job failed, was cancelled or ran out of time after Fermata's data was back,** those lines are further up. Search the log of the run that restored for `fermata:`: the run after it may say nothing of them. If you can't find that log, do what the table's last row says. That is safe in every case.

**Expect an alarming email.** Within about an hour of the restore, Fermata writes to you that Lockdown was turned on from the terminal, and that someone holds your second factor or your Cloudflare account if you didn't do it. After a restore, it was the deploy. Check that the time in the email is the time of that deploy's job; then it needs nothing, no new key either. If the time is another one, take the email at its word and follow the [Lockdown runbook](lockdown.md). None comes if Lockdown was already on in the copy. Turning Lockdown off sends an email too.

**Don't revert this part of the deploy while a restore isn't finished.** An older deploy would finish it without the step above, and what was ended since the copy would be back. Run the deploy again until it passes.

Three things nobody can bring back or keep:

- **If the log was lost with the database,** someone who used Forget me since the copy is back. The log's line says so. If you know who asked, do it again.
- **Wrong codes are counted from zero again.** The limit on guesses at the Owner's codes, and on Sign-in links, starts over once. Alerts that hadn't been sent are lost.
- **Fermata's own keys are the copy's,** as [below](#what-a-restore-does).

#### Turning Lockdown off after a restore

Owner: on your Mac, in the repository's folder, run:

```sh
development/scripts/lockdown/lockdown.sh off production
```

It worked if it ends with a row whose state is `off`. For staging, name `staging`. Or use the Lockdown section of the Grants page, with a fresh code. After a restore no key has to be replaced first, unless you had pressed Lockdown yourself because one leaked: then follow [After a Lockdown](lockdown.md#after-a-lockdown). If the command stops, look under "If it stops instead" in [From the terminal](lockdown.md#from-the-terminal).

While it is on, nobody can connect, the chat is closed, the home page shows its built-in text, and the site's other Pages from Fugue say that they are paused. The live checks that follow a deploy fail for the same reason.

**After a restore on staging, production's next release waits until this is done,** a restore of production's own data too:

1. Turn Lockdown off on staging.
2. On GitHub, open the deploy run that the push to `main` started, and re-run its failed `staging-live` job there. In a run that someone started by hand that job doesn't count, and production stays [refused](deploy.md#a-refused-promotion).
3. Once it passed, have the agent account start a fresh run for production, which you can then approve ([why not you](deploy.md#a-run-stephen-started-himself)).

### What the messages mean

A run that stops on a loss is red with `lost data (OPS-0005)` or, from the dry run, `dry-run: refused:`. Nothing was migrated, no Worker was deployed and no key was made.

| The message says | What was lost | What to do |
| --- | --- | --- |
| `store is lost` and `No copy of it can be restored` | the store, and every copy is unusable for the reason named | a database: undelete it. Otherwise ask an agent the same day; no copy is kept past 90 days |
| `Backblaze has no copy that can be used either` | what the line before it names; the reasons are given by copy | a database: undelete it. Otherwise ask an agent the same day |
| `no copy could be brought from Backblaze` | what the line before it names. Backblaze was down or refused, its key is missing or no good, or Cloudflare's bucket took no file | run the workflow again. If it says the same and names Backblaze or its key, make new keys ([below](#the-copy-at-backblaze)), which work at once. If it names `Cloudflare API PUT`, new keys don't help: most likely an altered file of that copy is in Cloudflare's bucket, locked for up to 30 days. Ask an agent |
| `is in Cloudflare's bucket already, so bringing it changes nothing` | what the line before it names, and the newest copy in both places can't give it back | ask an agent |
| `was brought from Backblaze into Cloudflare's bucket, as approved` | nothing new: this is the first of production's two approvals | run the workflow again and read its plan ([above](#when-only-backblaze-has-a-copy)) |
| `Backblaze wasn't asked for a copy, since the approved plan didn't say so` | what the line before it names, lost since the plan was made | nothing was changed. Run the whole workflow again for a new plan |
| `store is lost` and `has nothing in it either` | a store that every copy has empty | ask an agent: nothing says whether it ever held data |
| `can't be loaded from the copy of ...` | Fugue's bucket or database, whose copy doesn't fit what is left of the other: Fugue would serve nothing from it | **every deploy to that environment waits until OPS-0005's PR 8**, which can put both back to one copy. For a database, undelete it instead. Ask an agent the same day |
| `store has lost index/current` or `pages/index/current` | the list of Fugue's published Posts or Pages, though something else is in its bucket: often a first Page published after the bucket was lost | **every deploy to that environment waits until OPS-0005's PR 8**, because no deploy may write over a bucket with something in it. Don't empty the bucket to get past it. Ask an agent the same day |
| `Worker is gone while its data is there` | the Worker, and with it the keys its data needs, and this time the copy can't give them back; the message says why | don't make the Worker by hand: it would get new keys. `sealed to no recovery key` means the job's own key is no good ([bootstrap](bootstrap.md#the-recovery-keys)). `another ... store` means the data isn't the data the copy was made of: ask an agent |
| `only a run that deploys its Worker loads it` | a store of a component that is held from deploys | nothing is loaded for it until it is deployed: ask an agent |
| `what changed since that copy couldn't be done again` | nothing new: Fermata's data is loaded, and Cloudflare failed during [the step after it](#after-fermatas-database-came-back) | run the deploy again. Fermata isn't deployed until that step is done |
| `its restore from ... stopped` | nothing new: Cloudflare failed part-way, or the store doesn't hold what was put in it | run the deploy again. If it stops at the same place twice, ask an agent |
| `the approved plan named the copy of ...` or `the approved plan named no copy for ...` | the store or Worker named, and the copy the production job would use isn't the one you approved | nothing was changed. [Go on after such a stop](#a-deploy-that-finds-lost-data), above |
| `passed-over.json lists ... for it, which is the id of none of its copies` | the store or Worker named; and someone listed a copy that isn't there, mostly by a mistyped id | nothing was changed. Copy the id from the line that named the copy, and correct the list ([above](#a-deploy-that-finds-lost-data)) |
| `no list from production-plan of the copies it named` | nothing is known to be lost: the job wasn't told what was approved | run the whole deploy workflow again, not only the failed job |
| `its restore marker ...` or `its restore can't go on` | nothing new: an earlier restore isn't finished, and this run can't finish it safely | don't remove the marker by hand: without it the next deploy would make new keys or serve half the data. Ask an agent |
| `there is no copy to compare it with` | perhaps nothing: a store is empty or a Worker is missing, in a component that has had good copies, and none can be checked | the daily check below says why. Repair the copies first, or find out who removed them |
| `the check for lost data failed`, or an error from Cloudflare's API | nothing is known to be lost: Cloudflare couldn't be asked | run the job again; a refusal (401 or 403) needs the token looked at ([bootstrap](bootstrap.md)) |

A store that is empty but is the same one its copies name was emptied, not lost. The deploy says so, leaves it alone and goes on. Fermata's client registrations and its safety log never stop a deploy, and nothing ever loads the safety log: one that came from a copy can't say what happened after it.

## A deleted database

Act the same day: after 7 days Cloudflare refuses.

- **Production, before you approve a deploy:** nothing is in the way. Leave the approval waiting or reject it, undelete the database, then run the deploy again.
- **Staging, or production once a deploy has run since:** the deploy has already made a new database with the same name, and it has loaded the copy into it. Cloudflare then asks for another name for the one that comes back. Ask an agent before you undelete: the config has to point to the right one afterwards.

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
| `safety-left-out-as-too-large` | the copy is good, without Fermata's safety log. Should its database be restored from that copy, the run can't tell whether the log is whole, and [takes the worst as true](#after-fermatas-database-came-back) | very many people pressing Forget me, or someone making them: the same page |
| `<store>-shrank-sharply` | the copy is good, but the store lost over half its rows since the last one | find out why before the older copies go, 30 days on |
| `<store>-is-empty-but-had-data-in...` | the store looks lost; no copy made since counts | start with the sections above. If the store was emptied and not lost, a deploy goes on and only names it, so don't wait for a red run |
| `posts-lost-an-index-it-once-had` | Fugue's bucket no longer has the list of its published Posts or Pages, though its database says there was one, so there is no copy of Fugue tonight and the older ones stay | the same day: a deploy stops on it too, [above](#a-deploy-that-finds-lost-data) |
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
- **Three keys for each environment**, each for its one bucket: the Worker's adds and hides files; the daily check's (in `drift`) sees names, sizes and locks; and one that reads. The `staging` and `production` jobs of the deploy hold that one and use it only for a restore, [above](#when-only-backblaze-has-a-copy). If it is missing or isn't a key, the run's summary has a warning and the deploy goes on.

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
