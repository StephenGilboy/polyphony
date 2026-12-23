---
id: FU-385
picked_up_by: "CAD-0010 (its plan)"
status: "closed: CAD-0010 is withdrawn (D-291)"
---

CAD-0002 plan review note 2: CAD-0010's acceptance line 1 still says `initialize` then `tools/list`; reword it to the 2026-07-28 form (`server/discover` and `tools/list`, or `initialize` for 2025-era clients). Its JWT security lines are met by CAD-0002's Access gate (`src/shell/access_gate.ts`, Counterpoint's `verifyAccessAssertion`); CAD-0010 maps the verified `AccessIdentity` passed to `authenticate(request, { access })` and never re-verifies the assertion or reads `CF-Access-*` headers itself.
