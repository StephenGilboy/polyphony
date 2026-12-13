---
id: FU-638
picked_up_by: "Its own fix PR, before the first production approval"
status: "done: this PR (the digest's job-output form maps each hex digit to g..v; `production` accepts only that form and its refusal names the cause)"
---

INFRA-0004 (D-171): GitHub drops the `production-plan` job's `digest` output whole when any secret's value appears in it ("Skip output 'digest' since it may contain secret"), and a short numeric secret (the budget alert limit) turns up inside a 64-character hex digest in about one run in five, so `production` gets no digest and refuses. Seen on run 49002467154 (Dec 12), the first run to reach the production gate after Echo worked end to end on staging. Write the job output (and the summary) in a form no numeric or hex secret can appear in.
