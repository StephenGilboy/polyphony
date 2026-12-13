---
group: "2026-12-07 Accessibility"
---

### D-128 Screen-reader runners are set up with Guidepup's CLI from the lockfile, not its retired action [DECIDED 2026-12-08 by Stephen (approved with the ACC-0003 plan); written by ACC-0003; amends D-126]
- `@guidepup/setup` and `@guidepup/guidepup` are pinned exactly in the a11y testkit's `package.json` and lockfile, and run only by the testkit's script (`edge/packages/a11y-testkit/scripts/screen-readers.sh`). The screen reader assets they install (NVDA, VoiceOver's preferences) are checked against the sha256 in `@guidepup/guidepup`'s manifest.
- D-126's action list is `actions/upload-artifact` alone: Guidepup's setup action is not allowed.
- D-126's "schedule, for workflows that run main only" is applied as "a workflow whose only trigger is `schedule`" (GitHub runs a scheduled workflow only on the default branch).
- D-126's "named macOS and Windows images for the screen-readers workflow only" covers both files, `screen-readers.yml` (pull requests) and `screen-readers-nightly.yml` (schedule), with exactly `macos-26` and `windows-2025`; no other macOS or Windows label is allowed.
- D-126's "issues write only on a job that runs from schedule on main" is applied as: a job in a schedule-only workflow, with no environment and no other scope above read, whose `if:` is exactly `github.event_name == 'schedule' && github.ref == 'refs/heads/main'`, alone or after `always() && `.
*Why:* `guidepup/setup-action`'s README says since 2026-09-26 that it is no longer supported and to use the CLI directly, and its last release bundles a setup seven minor versions behind. Running the CLI from the lockfile adds no third-party action to the repository's allowed list, so this only narrows D-126.
*Alternatives:* pin the retired action at its last release (unsupported, older setup); one workflow with a job-level guard for the issue writer (works, but leaves `issues: write` in a file a pull request runs).
