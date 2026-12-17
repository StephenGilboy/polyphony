---
id: FU-742
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The Owner (2026-12-17) wants a home page on the production host so visitors see that something is there; CAD-0005 left `/` unserved until OVT-0007. Route `/` and `/index.md` to Overture in production too (D-369), and change production's smoke check from "the home page is not served" to "it answers 200", with `/connect` and `/chat` still unserved.
