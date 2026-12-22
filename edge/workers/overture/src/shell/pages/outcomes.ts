// Counterpoint's say on what a Panel shows (OVT-0010, D-384): `panelOutcome`
// under the Copy times this deploy configures. The one file of Overture that
// loads Counterpoint's code, and with it its WASM.
import { type PanelOutcome, type PanelOutcomeInput, panelOutcome } from "@polyphony/counterpoint";
import type { PagesConfig } from "../../domain/compose/config.ts";

/** An input Counterpoint refuses shows nothing of a Motif's: the note. */
export function outcomesUnder(pages: PagesConfig): (input: PanelOutcomeInput) => PanelOutcome {
  const policy = { copy_fresh_secs: pages.copyFreshSecs, copy_stale_secs: pages.copyStaleSecs };
  return (input) => {
    const outcome = panelOutcome(input, policy);
    return outcome.ok ? outcome.value : { type: "note" };
  };
}
