---
id: FU-607
picked_up_by: "OPS-0007"
status: "open"
---

OPS-0009: the bootstrap's state tokens are user tokens with a 90-day expiry. OPS-0009's roll resets `polyphony-tfstate-staging-readonly`'s; the others (staging read-write, production's and shared's) expire about 90 days after 2026-12-07. Cover them in OPS-0007's rotation, with a warning before they lapse.
