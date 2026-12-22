---
id: FU-869
picked_up_by: "OVT (after OVT-0011)"
status: "open"
---

OVT-0011's last PR makes the config check accept and ignore `description`, `examples` and `showcase` in `POLYPHONY_OVERTURE_SITE`, with a notice, so the Owner needn't edit the variable in the same moment. Once no environment's variable holds them, refuse them like any other unknown member and drop the list of ignored names. Until then, reverting that PR still finds the values.
