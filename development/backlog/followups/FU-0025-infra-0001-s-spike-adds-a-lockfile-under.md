---
id: FU-025
picked_up_by: "INFRA-0001"
status: "closed: done in PR #3 (`.github/dependabot.yml` lists `/infra/spikes/route-precedence`); INFRA-0001's PR notes"
---

INFRA-0001's spike adds a lockfile under `infra/spikes/route-precedence`. PLAT-0005's hygiene check fails while a tracked lockfile's directory is missing from `.github/dependabot.yml`, so INFRA-0001 adds `"/infra/spikes/route-precedence"` to the npm `directories` and widens its `paths:` with `.github/dependabot.yml`.
