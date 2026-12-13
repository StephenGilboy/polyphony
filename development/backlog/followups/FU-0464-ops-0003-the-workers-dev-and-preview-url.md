---
id: FU-464
picked_up_by: "OPS-0004 or Stephen"
status: "open"
---

OPS-0003: the workers.dev and preview-URL probes run only in the `staging` job (it holds the API token that reads the workers.dev subdomain); the nightly can't run them. Give `staging-live` a read-only way to the subdomain, or accept staging-job-only.
