---
id: FU-106
picked_up_by: "INFRA-0002"
status: "open"
---

INFRA-0002's gate step runs `development/scripts/environments/check.sh` (exit 0 pass, 1 fail), and its read-only check asserts no Worker Previews or preview hosts exist for Polyphony's Workers.
