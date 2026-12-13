---
id: FU-381
picked_up_by: "OPS-0003"
status: "closed: OPS-0003 (PR #84) - `refusedBy` in `development/live/lib/http.mjs` tells Access's refusals (401 or 403 without a Worker's JSON reason, or a redirect to `*.cloudflareaccess.com`) from a Worker's own JSON reason body"
---

CAD-0002: the live hook's staging probe reads any 401 or 403 as an Access refusal. Cadence answers 405 to the probe's GET on `/mcp` and 404 on the metadata path, before its own Access check, so the probe passes; the probe that replaces it should tell Access's refusals (Access's own page) from Cadence's (JSON bodies).
