---
group: ""
---

### D-15 CI for the public repo runs on GitHub-hosted runners only [PROPOSED 2026-12-06]
Polyphony's merge gate must not run on a self-hosted runner: on a public repo, a fork's pull request can run code on a self-hosted runner. Public repos get hosted runners free. The gate script is the same either way, so it still runs locally inside the pinned toolchain image.
*Why:* a public repo plus a self-hosted runner is a known way into the runner's machine.
