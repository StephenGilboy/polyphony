---
id: FU-813
picked_up_by: "CAD-0008"
status: "done (CAD-0008 PR 3: OwnerSwitch reaches ownerAction; no forget command, and a Motif never bound is still refused)"
---

CAD-0006 (plan, filed as FU-572 in the plan but never written as a file): the Motif registry's `ownerAction(motif, action, via)` (`edge/workers/cadence/src/shell/registry/durable_object.ts`) is reached by no code yet. CAD-0008 names the Owner's command-line path to it (and the Tool path for Disable). It also decides whether the Owner gets a command to forget an unbound Motif's entry: no probe run ever removes one (D-160), so a Motif that is unbound for good keeps its last state in the snapshot. Whether the Owner may disable a Motif before it is first bound is the same question: today that is refused (`unknown_motif`, D-390).
