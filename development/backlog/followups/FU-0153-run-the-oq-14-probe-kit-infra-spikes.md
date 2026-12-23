---
id: FU-153
picked_up_by: "Stephen (FU-153 results PR)"
status: "open"
---

Run the OQ-14 probe kit (`infra/spikes/access-coexistence/`, FINDING.md's runbook) after INFRA-0004's first staging apply and before CAD-0002's first staging deploy; a results PR closes OQ-14 and records whether a rotation also renews `expires_at`, the service-token JWT's `common_name`, whether a `--leaked` rotation's apply also clears an auto-disable, how a dashboard rotation's `client_secret_version` compares with the committed one (the runbook's leaked-secret step 3 sets the committed value to the account's), whether a renewal's create-before-destroy (two tokens with one name for a moment) is accepted, that the first apply plans no change to `client_secret_version`, and whether Access sessions issued to a service token outlive turning it off, with strict service token authentication off and on (INFRA-0008) (left unset until the first rotation, which assumes the account's first secret is version 1).

The results PR also sets INFRA-0005's `status: done` (FU-780): this run is the story's last check. It may instead record why CAD-0003's staging sign-ins (its PR 3) replace the kit.
