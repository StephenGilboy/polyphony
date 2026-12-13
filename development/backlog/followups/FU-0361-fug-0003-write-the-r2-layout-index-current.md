---
id: FU-361
picked_up_by: "FUG-0004"
status: "open"
---

FUG-0003: write the R2 layout (`index/current`, `posts/<sha256 hex>`) and the `fugue-post-index-v1` envelope with `signing_input`/`assemble`. Each new index's generation is exactly the last verified index's plus one (`next_index_generation`): re-signing at the same generation with different content would let a same-generation rollback (for example, undoing an unpublish) pass the floor. Scope the publish token to the bucket. Read the last index with `verifyPostIndex`.
