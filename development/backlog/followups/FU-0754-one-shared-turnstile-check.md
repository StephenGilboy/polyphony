---
id: FU-754
picked_up_by: "A later platform story, after OVT-0005"
status: "open"
---

OVT-0005 (plan, 2026-12-18): Overture's chat copies Fermata's pure Turnstile check (`edge/workers/fermata/src/domain/sign_in/turnstile.ts`) with its own action, `chat`, because the two Workers share no package for it yet. Two copies of one security rule drift. Move the check (test-key patterns, token shape, the strict and test-pair answers) into one shared package that both Workers import, and add a guard test that fails while a second copy of the test-key patterns exists under `edge/workers/`.
