---
id: FU-1036
picked_up_by: null
status: open
---

On Dec 25, 2026 the staging job of deploy run 51820867268 failed while applying motif-repertoire's D1 migrations, on Cloudflare's "internal error [code: 7429]". One re-run passed with no change. Check that applying the same migrations twice is safe after a failure part way, and if it is, have the deploy try that step again a few times on this error only.
