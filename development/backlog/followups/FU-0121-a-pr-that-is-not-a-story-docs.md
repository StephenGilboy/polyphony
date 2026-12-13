---
id: FU-121
picked_up_by: "PLAT-0004's follow-on, or INFRA-0004"
status: "open"
---

A PR that is not a story (docs, Dependabot actions bumps, FU-026) has no merge path through `review-and-merge.sh`: it refuses them as "not a story PR". Add a non-story mode (`<type>: <what> (#<PR>)`, CI and scope on a path allowlist, no plan check) or decide that a person merges those.
