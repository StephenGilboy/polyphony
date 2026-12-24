---
id: FU-1006
picked_up_by: "REP (after REP-0021 PR 1 runs on production and both stored configs are rewritten)"
status: "open"
---

REP-0021 PR 1 moves `shelf_expiry_days`, `max_open_proposals`, `max_import_batch` and `approval_expiry_minutes` into code, and lets a stored Library config keep them, unread, so that a rollback still works. Once both environments' configs are stored without them (`repertoire-config-set.sh --check` names any that are left), make the config reader refuse them as `unknown_field` again and drop the four names from it and from the set script. The deploy judges the stored config before anything is deployed, so a config that still holds one stops the run and names it. Found while planning REP-0021.
