---
id: FU-963
picked_up_by: "ANT-0008, before staging's live checks"
status: "open"
release: ANT-0009
---

ANT-0006's plan (2026-12-23): `antiphon.intake` and `antiphon.send` explain a refused Message by its Field's label (D-123), but as an error message, and Cadence replaces every Motif error text with a fixed one (`edge/workers/cadence/src/domain/result.ts`), so a visitor's agent only sees "Invalid arguments." and can't put the Message right. FU-821 gives error codes their own fixed texts, which wouldn't name the Field either. Fix in Antiphon: answer a refused Message as an `ok` result with its findings (Field label and rule), as Fugue and Tonic answer a refused draft, with a test that no value the visitor typed comes back.

Two more answers are lost the same way: with no Vocabulary set, `antiphon.send` answers an `unavailable` error ("not taking Messages yet", `notTakingMessages` in `motif-antiphon/src/domain/tools.ts`), and a send limit's refusal is an error too, so a visitor reads "The tool failed." for both. Same fix: an `ok` result carrying the fixed words. ANT-0009's empty state depends on it.
