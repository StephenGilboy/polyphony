---
id: FU-462
picked_up_by: "CAD-0003"
status: "done: CAD-0003 PR 1 (D-290): every answer `nosniff`, the metadata `public, max-age=300`, everything else `no-store`; live scenario `cadence.headers`"
---

OPS-0003: Cadence sets no security headers on its answers; decide them (at least `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`), then add the live scenario.
