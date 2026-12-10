# INFRA: Infrastructure
Environments and how they're built (D-46, D-47). Workers' routes and bindings live in each `wrangler.jsonc`; everything else in Cloudflare is OpenTofu under `infra/`, applied by CI.
Written: INFRA-0001 route spike; INFRA-0002 infrastructure as code; INFRA-0003 environment config and naming; INFRA-0004 deploy pipeline; INFRA-0005 staging behind Access; INFRA-0006 the Subject pepper and the Owner SubjectId from the bootstrap; INFRA-0007 staging's mail capture store (FU-461, D-46).
The old INFRA-0002 outline (a HUMAN checklist for account steps) is replaced by INFRA-0002 and INFRA-0004: each step it listed is now declared or automated, and the steps that stay human are listed in INFRA-0004's bootstrap.
