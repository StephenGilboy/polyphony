---
group: "2026-12-07 CI time"
---

### D-205 The gate restores no cache [PROPOSED 2026-12-07; written by PLAT-0008]
CI's check workflow restores no cache: no cache action, no setup action's cache (`package-manager-cache: false` stays), and no restored `target/`, `~/.cargo` or pnpm store. The gate gets its speed from not repeating work (the offline record) and from running the suites in parallel lanes. A cache of downloads checked against pinned sha256 on use may be proposed later (FU-341).
*Why:* a pull request's run restores the base branch's and the default branch's cache entries; those entries are not signed or verified, and any code that ran on `main` (a merged dependency, a build script) could have written them. Restored build outputs would then run inside the offline proof.
*Alternatives:* `actions/cache` or sccache over `target/` (rejected: unverified build outputs); a cache of only the verified tool and browser downloads (saves a minute or less and needs a new allowlisted action; FU-341).
