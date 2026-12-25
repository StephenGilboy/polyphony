// Which Motifs production's chat reaches: those Cadence binds there. Pure.
import { readJsonc } from "../../../../development/scripts/environments/lib/jsonc.mjs";

type Config = { readonly env?: { readonly production?: { readonly services?: readonly { readonly binding: string }[] } } };

/** The `MOTIF_*` bindings of production in Cadence's wrangler.jsonc. One that isn't `known` stops the run: its Tools would be missing from what is measured. */
export function boundMotifs<Known extends string>(configText: string, known: readonly Known[]): readonly Known[] {
  const config = readJsonc(configText) as { ok: true; value: Config } | { ok: false; error: string };
  if (!config.ok) throw new Error(`Cadence's wrangler.jsonc: ${config.error}`);
  const bound = (config.value.env?.production?.services ?? []).map((s) => s.binding).filter((b) => b.startsWith("MOTIF_"));
  if (bound.length === 0) throw new Error("Cadence's production binds no Motif");
  return bound.map((b) => known.find((k) => k === b) ?? unknown(b));
}

function unknown(binding: string): never {
  throw new Error(`Cadence's production binds ${binding}: add its manifest to evals/tools.ts and its Tools' answers to evals/site.json`);
}
