---
id: FU-835
picked_up_by: "A CTR story"
status: "open"
---

`@polyphony/counterpoint`'s size checks before WASM in `checkAnswers` (the form and the response) and `formElicitationDeclared` (the `_meta`) have no package test: a test one byte over `MAX_INPUT_REQUIRED_BYTES` / `MAX_RETRY_BYTES` for each argument should answer the TooLarge error without calling into WASM. Found by CTR-0010 PR 2's code review (non-blocking).
