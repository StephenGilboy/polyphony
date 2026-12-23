---
id: FU-942
picked_up_by: "FU-724, or its own PR before it"
status: "open"
---

`screen-readers.yml` can't hear a page with VoiceOver on `main`: its set-up runs `check.sh --only browsers`, which does nothing while the a11y checks are paused (D-354), so Playwright finds no WebKit ("Executable doesn't exist", run 51251468536, 2026-12-23). `a11y-nightly.yml` sets `POLYPHONY_A11Y=1` for its job (D-378); this one doesn't. With the same setting in `edge/packages/a11y-testkit/scripts/screen-readers.sh` the job ran (run 51251869430).

Done when a hosted run on `main` hears the pages with VoiceOver. FU-724 fixes it too, by ending the pause.
