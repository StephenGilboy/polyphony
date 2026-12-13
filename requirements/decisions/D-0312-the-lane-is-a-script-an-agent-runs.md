---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-312 The lane is a script an agent runs; no workflow merges [PROPOSED 2026-12-10; written by PLAT-0012; applies D-43, D-172]
- `merge-lane.sh` does the routine work: lock, labels, order, conflict check, `review-and-merge.sh`, comments. An agent session runs it and handles what needs judgement: telling a PR's thread about a block, and a red `main`.
- The lane refuses to run in CI, as `review-and-merge.sh` does. No GitHub Actions workflow merges.
*Why:* merging is a person's act here, and a workflow that merges would need a write token in CI. The script keeps the routine part deterministic and cheap; the agent is there only for the parts that need reading.
*Alternatives:* an Actions workflow on label events (write token in CI, and it could not run `review-and-merge.sh`); an agent doing every step by hand (slower and less predictable).
