---
id: FU-108
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004's jobs read D-104's config from Environment variables and secrets (`deploy/lib/config.mjs`; the names are in `repo-settings/settings.json`)"
---

INFRA-0004's deploy job sets the guard's deploy config per GitHub Environment (D-104): `POLYPHONY_STAGING_HOST`/`_ZONE` and `POLYPHONY_PRODUCTION_HOST`/`_ZONE` as variables on both environments, and the Owner's identity (`POLYPHONY_OWNER_DISPLAY_NAME` ... `POLYPHONY_LICENCE_REQUEST_POINTER`, listed in `development/scripts/environments/README.md`) as variables or secrets (the Owner email and Access identity as secrets, D-06); its workflow policy never echoes them. The repo's routes stay `{{host}}`/`{{zone}}`.
