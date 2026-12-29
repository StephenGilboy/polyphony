---
id: FU-1079
picked_up_by: "FER-0026's PR 2, or the next PR for the Owner that touches either file"
status: "done: this PR"
---

Since FU-1072 every new draft link's secret fits Cloudflare's rule for masking it in Workers Logs. Two documents still say that about 1 in 172 isn't masked: the accepted risk about a draft's page in `development/threat-model.md`, and the last step of "Trying a draft's link on staging" in `development/runbooks/deploy.md`. They overstate the risk now, so nothing is unsafe meanwhile. A fix PR may not change either file, so FU-1072 left them.

Say there that new secrets are drawn to fit the rule, and keep that the rule is Cloudflare's to change. D-463's "no log of the address" can get the same line. Zone analytics are untouched: they can hold the whole address.
