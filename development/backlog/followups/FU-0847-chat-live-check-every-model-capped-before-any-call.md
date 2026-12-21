---
id: FU-847
status: "open"
---

FU-846 code review round 1 (2026-12-21, non-blocking): when every callable model is refused `cap` before its first call, `overture.chat-tool-question` passes with only warnings, so that run proves no model answers at all. A broken cap looks the same (a cap set below one call's `callBound`, or a `callBound` regression), and the Tool question is staging-only, so such a regression could reach production with only a `::warning` on the run. Fix options: fail when every model was capped before any call on a run where no earlier run that UTC day passed, or have the `cap` refusal say whether the cap is used up or can never fit one call, so the check can tell them apart. Also add one fake each for "a capped model beside one that answers" and "every model capped mid-answer".
