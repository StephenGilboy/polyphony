---
id: FU-849
status: "open"
---

FUG-0014 plan: Pages get draft, show, discard, publish, unpublish and list Tools, but not the Post's `post_versions`, `restore_version` and `withdraw_version`. `page_history` is written from FUG-0014 PR 2b on, so `fugue.page_versions`, `fugue.restore_page_version` and `fugue.withdraw_page_version` can be added later without a migration, reusing `restored_draft`'s rule (next revision, updated now).
