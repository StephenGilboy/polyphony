---
id: FU-223
picked_up_by: "FUG-0006"
status: "open"
---

FUG-0006, from FUG-0013: re-check Workers AI's live `schema-output.json` for Llama Guard (the core reads both the object and the string form strictly); try custom Llama Guard categories; grow `crates/fugue-core/tests/fixtures/moderation_eval.json` into `development/evals/fugue-moderation`, measuring the real models against the `known_over_drop` S2 cases and failing a release whose sorter flags any `d131_must_keep` case.
