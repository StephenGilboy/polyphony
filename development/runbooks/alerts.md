# Runbook: what each alert means

Each alert in this table is a Cloudflare notification policy in OpenTofu (OPS-0004, D-305). It emails the addresses in `TF_VAR_alert_emails`, and nothing else: no webhook or paging service. The thresholds are environment secrets, never figures in the repo (D-06).

| Alert | Name | Root | Fires when |
| --- | --- | --- | --- |
| [Spend](#spend) | `polyphony-alertsbudget-shared` | shared | the account's usage-based spend this billing cycle passes `TF_VAR_budget_alert_limit` |
| [Worker errors](#worker-errors) | `polyphony-alertsissues-shared` | shared | Workers Issues finds a new or returning failure in a Worker with Issues on |
| [Access token expiry](#access-token-expiry) | `polyphony-accessexpiry-staging` | staging | a staging Access service token expires within about a week |

Fermata sends two more itself, to `OWNER_EMAIL`: [Sign-in emails](#sign-in-emails), when an hour's Sign-in mail jumps, and [Your blog changed](#your-blog-changed), when something on the public blog changes. Its Owner sign-in and Lockdown mails say in themselves what to do.

The shared root is applied by the `production` job, after Stephen approves the run (`development/runbooks/deploy.md`). So a change to the two account-wide alerts goes live on the next approved production run.

## Spend

Alert type: `billing_budget_alert`.

Cloudflare's budget alert (D-305) watches the whole account's usage-based spend for the billing cycle. Cloudflare works it out once a day for the day before, so it fires the day after the threshold is passed, and once per cycle. It never stops anything (Stephen chose alerts and no account-wide spending limit, FU-310).

It is also the backstop for a flood: a flood shows up as spend before anything else on the account. Cloudflare may also have made its own default budget alert on the account; that one is Cloudflare's, not managed here, and both can fire (OPS-0004 PR notes).

First three checks:
1. Which product is spending, from the billable usage figures. Owner: the account's Billing, Billable Usage page, filtered to the current cycle.
2. Whether a caller hit its own cap: [a model cost spike](incidents/model-cost-spike.md).
3. Whether it is a flood: [spam or a flood](incidents/flood-on-antiphon-or-fugue.md), and what each Worker logged (below).

## Worker errors

Alert type: `workers_observability_real_time_issue`.

Workers Issues groups a Worker's uncaught exceptions, failed invocations, 5xx answers and error-level log lines, and this alert emails on each new or returning issue (D-306). It covers every Worker on the account that has Issues switched on; OPS-0004 PR 3 switches it on for Polyphony's Workers. Until then the policy exists and fires on nothing.

A Worker's logs are sampled by `head_sampling_rate` (OPS-0004 PR 3). Below 1, Issues can miss a failure that happened only in an unsampled request.

First three checks:
1. Which Worker and which outcome: the alert names the Worker; its log lines carry `outcome` and `reason` codes only, never a request's content (D-305).
2. What changed: the Worker's recent deployments, `pnpm wrangler deployments list --name <the Worker's name>`, run from `edge/` with a read-only token.
3. Whether staging shows the same: run the live checks (`development/live/README.md`).

## Access token expiry

Alert type: `expiring_service_token_alert`.

Staging's Access service tokens (INFRA-0005, INFRA-0008) expire. Renewing one is in `development/runbooks/staging-access.md`, "Renewing a token".

## Sign-in emails

Fermata's mail "Unusual number of sign-in emails", which names the environment it came from.

In one hour Fermata made at least five times as many Sign-in links as the per-email limit's count (`per_email.count` in `POLYPHONY_FERMATA_SIGN_IN_LIMITS`, whatever its window), and never fewer than a fixed floor (`edge/workers/fermata/src/domain/sign_in/volume.ts`). It counts links for sign-ins and for the connections page together, and not requests a limit held back, which send nothing. A link counts even if Email Service then refused its mail. It looks once an hour and mails at most once a day per environment. It only tells the Owner: the limits (D-268) do the stopping.

First three checks:
1. Whether it is real people: was the site just shared somewhere? If the number of addresses is close to the number of emails, it is either that or a flood across many inboxes; many emails to few addresses is one person's inbox being filled.
2. Whether it is still going: `sign_in_volume_jumped` in the environment's Fermata logs, one line for each hour with a jump. The mail gives only the hour it counted, and a small jump uses up the day's mail, so a bigger one after it shows only here. `sign_in_turnstile_failed`, `sign_in_ip_limited` and `sign_in_email_limited` show how much the guards are holding back. No line holds an address.
3. Whether mail still goes out: `sign_in_mail_failed` with an `E_*` code means Email Service refused some, and real sign-ins may be missing theirs.

If it is a flood and it is still going:
- Tighten `per_network` or `per_email` in the environment's sign-in limits and deploy. The new numbers go in the deploy config, never in a pull request.
- Owner: Lockdown (`development/runbooks/lockdown.md`) pauses sign-in links, but it also ends every connection, and the connections page can still send its own links, so people can see and revoke theirs. Use it only if tighter limits don't hold.

## Your blog changed

Fermata's mail "Your blog changed on" (or "may have changed on") and the site's name with its environment (FER-0027, D-467).

It comes when a Post or a Page is published or taken down, the home page moves, or a stored version is deleted, whoever's connection it came through, the Owner's own too. The first change is mailed at once, and later ones together with the hourly run, so at most two mails an hour. It says what to do in itself; [If a connection may be in the wrong hands](owner-sign-in.md#if-a-connection-may-be-in-the-wrong-hands) has the longer way.

- **"This may have happened"** means that nobody learned how the call ended, for example because Fugue's storage failed or a client hung up. Look whether it did. Several at once usually mean trouble in Fugue, not a stranger.
- **It doesn't tell** of drafts, of draft links, or of text: only a name, a path, a time and a connection.
- **"Nothing was changed: a note for the Owner about this change couldn't be stored"** is what an app says when Fermata couldn't store the notice. Then no Post or Page can be published, taken down or deleted through a Tool. To hide something at such a time, [Disable Fugue](motif-switch.md).

| Log line | Worker | What it means |
| --- | --- | --- |
| `owner_notice_missing` | Cadence | a call wasn't made because it had no notice: `not_stored` when Fermata didn't store it (look at Fermata's log and its database), `no_way` when it came through a door that gives none, which should never happen |
| `owner_notice_unsettled` | Cadence | Fermata didn't take how a call ended, so the mail will say "may have" |
| `owner_notice_failed` | Fermata | its database couldn't be read or written; the notices it has are kept |
| `owner_notice_mail_failed` | Fermata | Email Service refused the mail, with its `E_*` code; the next hourly run tries again, and a new change tries at once only an hour after the last try |

## Changing an alert

- The addresses: the `TF_VAR_alert_emails` secret of the `staging`, `production-plan`, `production` and `drift` environments, a JSON list, set through the bootstrap's config (`development/runbooks/bootstrap.md`). An empty list fails the plan: every alert needs somewhere to go.
- The spend threshold: the `TF_VAR_budget_alert_limit` secret of the `production-plan`, `production` and `drift` environments, a dollar amount greater than zero, with at most two decimals.
- The Sign-in email alert: a pull request to Fermata's `src/domain/sign_in/volume.ts`. It goes to `OWNER_EMAIL`, not `TF_VAR_alert_emails`.
- Anything else (a new alert, another destination kind): a pull request to `infra/modules/observability/`, whose tests pin email as the only destination.
