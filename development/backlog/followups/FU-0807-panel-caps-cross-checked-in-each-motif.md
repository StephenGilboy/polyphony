---
id: FU-807
picked_up_by: "A Fugue or Tonic story, or a small fix(FU-807)"
status: "open"
---

CTR-0009 (plan approach 1, round 1 and 4 notes): each Panel kind in `crates/counterpoint/data/panels.json` copies facts that belong to a Motif, and nothing in that Motif fails when they drift. Counterpoint can't test them itself, because `fugue-core` and Tonic depend on Counterpoint, not the other way. Add tests on the Motif side that read `PanelVocabulary::shipped()` and fail when:

- a Motif's answer limit grows past its kind's caps: `fugue-core`'s `MAX_POST_BYTES` (plus tallies, featured Responses and the frame) past `fugue.read`'s `max_bytes`; `MAX_PAGE_SIZE` past `fugue.latest`'s `max_items`, or the largest latest page past its `max_bytes`; Tonic's largest Profile answer past `tonic.profile`'s `max_bytes`;
- a kind's Scope differs from its Tool's `required_scope` in the Motif's manifest (`fugue.latest`, `fugue.read`, `tonic.profile`);
- Fugue's `is_slug` and the vocabulary's `slug` charset accept different strings;
- Fugue's not-found answer (`not_found(frame)`) is not refused as `PanelAnswerRefusal::NotFound` by `check_panel_answer`, or a real `public_post` answer is not accepted (CTR-0009 PR 3 pins the member sets against `crates/fugue-core/schema/*.schema.json`, but not a built answer);
- the deepest real answer nests past `MAX_PANEL_ANSWER_DEPTH` (32).
