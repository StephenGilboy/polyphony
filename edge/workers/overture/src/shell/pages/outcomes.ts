// Counterpoint's say on a page's Panels (OVT-0010, D-384): `panelOutcome`
// under the Copy times this deploy configures, and each Panel's `copyKey`. The one file of Overture that
// loads Counterpoint's code, and with it its WASM.
import { type PanelArgs, type PanelOutcome, type PanelOutcomeInput, type ViewerTier, copyKey, panelOutcome } from "@polyphony/counterpoint";
import type { PagesConfig } from "../../domain/compose/config.ts";

/** An input Counterpoint refuses shows nothing of a Motif's: the note. */
export function outcomesUnder(pages: PagesConfig): (input: PanelOutcomeInput) => PanelOutcome {
  const policy = { copy_fresh_secs: pages.copyFreshSecs, copy_stale_secs: pages.copyStaleSecs };
  return (input) => {
    const outcome = panelOutcome(input, policy);
    return outcome.ok ? outcome.value : { type: "note" };
  };
}

/** A page source's Copy key at the public tier; null for arguments Counterpoint refuses. */
export function sourceKey(kind: string, args: PanelArgs): string | null {
  const key = copyKey(kind, args, "public");
  return key.ok ? key.value : null;
}

/** The most Blocks a Page has (Counterpoint refuses more), and the most Copy keys Cadence takes. */
const MAX_BLOCKS = 200;

/**
 * The Copy keys of a Page's Panels, each with its Panel kind's name. A Panel
 * Counterpoint doesn't list, or whose arguments it refuses, has none; nor
 * has any for a tier other than the public one (D-384). Whether the Viewer
 * may see a Panel is Cadence's plan's to say, not this.
 */
export function copyKeys(blocksText: string, tier: ViewerTier): Map<string, string> {
  const keys = new Map<string, string>();
  for (const b of blocksIn(blocksText).slice(0, MAX_BLOCKS)) {
    if (b?.type !== "panel" || typeof b.kind !== "string") continue;
    const key = copyKey(b.kind, b.args as PanelArgs, tier);
    if (key.ok && key.value !== null) keys.set(key.value, b.kind);
  }
  return keys;
}

type AnyBlock = { readonly type?: unknown; readonly kind?: unknown; readonly args?: unknown } | null;

/** Blocks nobody can read have no keys: Cadence refuses them itself. */
function blocksIn(text: string): readonly AnyBlock[] {
  try {
    const { blocks } = JSON.parse(text) as { blocks?: unknown };
    return Array.isArray(blocks) ? (blocks as AnyBlock[]) : [];
  } catch {
    return [];
  }
}
