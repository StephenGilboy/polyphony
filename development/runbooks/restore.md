# Runbook: restoring data

What can be brought back today, store by store. OPS-0005 is building nightly copies and a deploy that restores a lost store by itself; until that ships, only Cloudflare's own history can bring data back, and it covers D1 only. Later parts of OPS-0005 finish this page.

Every step that changes data is the Owner's (D-20, D-47). An agent helping finds the time to go back to, and tells the Owner what to run.

| Store | A bad change | The store is gone |
| --- | --- | --- |
| Fermata's, Fugue's and Repertoire's D1 | D1 Time Travel, in place, within 30 days | Cloudflare's undelete, within 7 days of the deletion |
| Fugue's R2 and Tonic's KV | No history: publish the text again | Nothing yet |
| Fermata's KV (client registrations) | No history: people reconnect, which registers their client again | The same |

## A bad change in D1

The steps, and how to undo them, are in [restoring Repertoire's library](repertoire-restore.md). They are the same for the other databases: use `polyphony-fermata-production` or `polyphony-fugue-production` in place of Repertoire's name.

Two things differ:

- **Fermata.** Going back also undoes any Lockdown, Forget me, new authenticator and spent backup code since that time. Straight afterwards, press Lockdown, forget again anyone who asked in between, and make new backup codes. If the authenticator changed in between, reset it with [the bootstrap](bootstrap.md).
- **Fugue.** Its R2 bucket stays as it is, so the search and the drafts go back while the published Posts don't.

## A deleted database

Act the same day: after 7 days Cloudflare refuses. Don't deploy first, because a deploy would make a new, empty database.

Owner: undelete it with Cloudflare's D1 undelete API (https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/undelete/). Nothing in this repo does it yet.

If the Worker is gone too, stop and ask before deploying: the deploy would make new keys, and data signed or sealed with the old ones can't be used with them.
