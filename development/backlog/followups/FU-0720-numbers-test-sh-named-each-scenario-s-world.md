---
id: FU-720
picked_up_by: "fix(FU-720)"
status: "closed: fix(FU-720)"
---

numbers.test.sh (Dec 13, main run 49164119046): each scenario's world was `$SCRATCH/w$RANDOM`, and two scenarios drew the same number, so `security_check_claims_refuses_with_no_ledger_or_two` failed on `ln: ... bin/gh: File exists` (the log names the scenario: the line above FAILED). Fix: each world is its own `mktemp -d` under the scratch folder.
