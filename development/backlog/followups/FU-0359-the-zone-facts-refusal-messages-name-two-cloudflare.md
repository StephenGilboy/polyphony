---
id: FU-359
picked_up_by: "The next story whose `paths:` cover `infra/modules/**` or `development/scripts/infra/**`"
status: "closed: INFRA-0002's permission-hints fix names the API's own groups, \"Origin Read\" and \"Mass URL Redirects Read\", and \"Sanitize Read\" for URL normalization"
---

The zone facts' refusal messages name two Cloudflare permission groups the API doesn't list: `infra/modules/zone-facts/main.tf` (lines 77, 88) and `development/scripts/infra/lib/zone-assert.mjs` (lines 16, 17) say "Origin Rules Read" and "Account Mass URL Redirects Read"; the API names are "Origin Read" (zone) and "Mass URL Redirects Read" (account). The bootstrap's token lists were corrected in the fix that filed this (found on Stephen's first bootstrap run, 2026-12-07, against the account's own `/user/tokens/permission_groups`).
