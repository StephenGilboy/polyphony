---
id: FU-876
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`fugue-core`'s property test `any_listed_page_answers_by_slug_and_its_slot` fails at random (found on PR #480's gate, 2026-12-22). It makes a Page name of up to 11 characters and writes it into the Page's text, so a name with ten digits in a row, such as `a0000000000`, is refused as a phone number (D-51). The refusal is right; the generator must not make such names.
