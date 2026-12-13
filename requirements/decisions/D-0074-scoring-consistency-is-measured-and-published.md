---
group: "2026-12-06 Arpeggio"
---

### D-74 Scoring consistency is measured and published [PROPOSED 2026-12-06]
A scoring skill in the repo tells an agent how to score an Option against a Rubric (score, Evidence, Guess). An eval (ARP-0006) runs it on a synthetic sample, 20 runs per Option by default, and reports rank stability, Criterion agreement and Guess honesty against hand labels. Method, sample, runner, analysis and results are all in the repo. Live runs spend money, so they run only with an explicit live setting and Stephen's approval of the spend (D-13, D-20); dry runs are the default.
*Why:* "agents can judge this reliably" should be a number anyone can check and rerun, including where it is weak.
