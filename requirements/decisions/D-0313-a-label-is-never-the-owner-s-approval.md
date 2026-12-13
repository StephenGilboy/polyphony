---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-313 A label is never the Owner's approval [PROPOSED 2026-12-10; written by PLAT-0012; applies D-20, D-172]
- The lane never merges a PR that changes `requirements/`, `.github/`, `infra/`, a Worker's `wrangler.jsonc`, the route table the deploy imports, the deploy, bootstrap, repo-settings, infra or environments scripts, what the deploy's setup installs or sources, or the gate's entry point (`check.sh`) and the merge tooling's own files, whatever its labels (`OWNER_PATHS` in `development/scripts/lib/merge_lane.py`, each with its reason). It labels such a PR `needs-owner` and comments; Stephen merges it in the GitHub UI. Stephen can widen the list, up to all of `development/scripts/` as in CODEOWNERS; it stops short of that so most platform PRs don't wait for him.
- The files are read with git from the head the lane fetched, and the merge is pinned to that head (`review-and-merge.sh --expect-head`), so a push after the lane looked can't slip an owner path in.
*Why:* agents act with Stephen's own token (D-172), so a label added "by" him can't show that he added it.
*Alternatives:* a label Stephen adds as his approval (indistinguishable from an agent's); a separate bot account for agents (declined for now on Dec 9).
