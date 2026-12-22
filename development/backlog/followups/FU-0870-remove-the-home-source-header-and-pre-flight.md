---
id: FU-870
picked_up_by: "OVT (after OVT-0011)"
status: "open"
---

Once production runs OVT-0011's last PR, the header `polyphony-home-source` and the production pre-flight that reads it protect nothing (D-402). Remove both together, with the runbook's lines about them. The staging live scenario that reads the header then finds the Page by its content.
