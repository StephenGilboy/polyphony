---
id: FU-848
status: "open"
---

FUG-0014 plan (D-393): Pages refuse Poll and Prompt Blocks because Responses, Reactions and votes are keyed to a Post (the `post` argument of `fugue.respond`, `fugue.react` and `fugue.vote`, and the `post` column of their tables). If a Page should ever carry a poll or a question, key those rows to a document (Post or Page) and widen the readers' write Tools, then lift the refusal in `fugue-core/src/page.rs`.
