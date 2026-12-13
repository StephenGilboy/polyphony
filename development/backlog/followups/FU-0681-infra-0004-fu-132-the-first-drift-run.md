---
id: FU-681
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

INFRA-0004 (FU-132): the first drift run after production's foundation apply (49063024004, Dec 13) failed on drift nobody made: the Fermata D1 databases' `file_size`/`num_tables` (staging and production) and both notification policies' `created`/`modified` (shared). The provider computes these from use, so every refresh moves them and the weekly drift check would stay red forever. Ignore drift in exactly those attributes of exactly those resource types, reported as `ignored drift:`; any other attribute, a drift with none to name, and every planned change still fail.
