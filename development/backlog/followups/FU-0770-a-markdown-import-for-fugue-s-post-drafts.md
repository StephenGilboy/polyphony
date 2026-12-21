---
id: FU-770
picked_up_by: "a later FUG story"
status: "open"
---

FUG-0004 plan: `fugue.draft_post` takes the Post document as JSON (Blocks). Writing in Markdown with front matter would be easier for the Owner, but Prompt and Poll Blocks have no form in the Markdown subset. Once the subset settles (FU-352), add an import that turns a Markdown Post into a draft through the same checks.

FUG-0014 (2026-12-21): Pages (`fugue.draft_page`) take JSON the same way and have no Poll or Prompt Blocks (D-393), so a Markdown import would serve Pages too, with Panel Blocks as a fenced or directive form.
