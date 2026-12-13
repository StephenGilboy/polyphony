---
id: FU-133
picked_up_by: "INFRA-0005"
status: "open"
---

Write `infra/modules/access` (application, policies, service tokens) and call it from the staging root only; the infra step refuses it anywhere else, and its resource types are already on the naming rule's list.
