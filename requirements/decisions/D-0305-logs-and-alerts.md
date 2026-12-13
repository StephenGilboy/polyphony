---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-305 Logs and alerts [PROPOSED 2026-12-10; the production token's Notifications Write DECIDED 2026-12-10 by Stephen (card); written by OPS-0004; applies D-06, D-39, D-47, D-104]
- Alerts are Cloudflare notification policies in OpenTofu, sent by email only (no webhook or paging service). Two are account-wide and live in the shared root, applied by the approved production run: the spend alert (Cloudflare's budget alert, `billing_budget_alert`, on the account's usage-based spend this billing cycle) and the Worker errors alert (D-306). Staging keeps its Access token expiry alert.
- Every alert's addresses come from one environment secret per job, `TF_VAR_alert_emails` (it replaces `TF_VAR_access_alert_emails`, which a deploy job now refuses by name), and the spend threshold from `TF_VAR_budget_alert_limit`. Neither has a default, and an empty address list fails the plan: an alert always has somewhere to go.
- Production's deploy token gains Notifications Write, the narrowest permission Cloudflare offers for alerts (account-wide: it can edit any notification policy, including staging's expiry alert, and nothing outside alerts); the production plan token gains Notifications Read.
- Workers persist only the shared logger's typed, allowlisted lines; invocation logs are off; a gate check bans `console.` elsewhere (OPS-0004 PRs 2 to 4).
- Cloudflare's own default budget alert, where it made one, is left as Cloudflare made it: not imported and not deleted.
*Why:* the spend alert is the backstop for both a runaway bill and a flood, and an alert made by hand would drift. Email keeps every Polyphony secret inside Cloudflare.
*Alternatives:* a Workers usage alert (`billing_usage_alert`) as the flood backstop (Cloudflare lists it for Professional plans and up, and its product ids aren't documented: FU-591); per-environment error alerts (no documented per-Worker filter for the Issues alert: FU-592); importing Cloudflare's default budget alert (an import that depends on a lookup can't be planned reliably, and leaving it costs nothing); a separate token for alerts (one more secret for the same reach).
