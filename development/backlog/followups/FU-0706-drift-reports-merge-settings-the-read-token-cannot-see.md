---
id: FU-706
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

INFRA-0004 (FU-132): the drift run's settings job (49083531085, Dec 13) reported all seven `repository.*` merge settings as "(absent)" drift. Their live values match `settings.json` (checked with Stephen's admin login): GitHub returns merge settings from `GET /repos/{owner}/{repo}` only to a token with contents read and write, and the settings token is read-only by design. When every merge setting is missing, report them as `not checked: ... (not visible to this token)` rather than as drift; a merge setting that is visible and differs, or only some of them missing, is still drift. Checking these settings some other way (for example a read-only check with Stephen's login) stays open: never give `GH_SETTINGS_READ_TOKEN` contents write.
