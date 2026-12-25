---
id: FU-1029
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Count a model call with no usable usage figure at its reservation. Overture's daily cap keeps a call's whole reservation when the call reports no usage (OVT-0005, security 23). A reported figure of 0 counts as no figure too: every call sends a prompt, so it always uses some tokens. The check is `reportedUsage` in `edge/workers/overture/src/domain/chat/cap.ts`.
