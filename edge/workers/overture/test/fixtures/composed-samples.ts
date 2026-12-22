// The sample composed pages (OVT-0010) for the a11y testkit and the markup
// check: each Panel kind as a fresh answer, as a stale Copy and as its
// note, and a page that shows the general line (D-395).
// A page's title names its sample, since titles must differ.
import type { PanelOutcome } from "@polyphony/counterpoint";
import { linkPlaces } from "../../src/domain/chat/places.ts";
import { type PageInput, composePage } from "../../src/domain/compose/page.ts";
import { panelKinds } from "../../src/domain/compose/panels/index.ts";
import type { PageAssets, PageView } from "../../src/domain/home.ts";
import { NOW, pageInput, planned } from "./compose.ts";
import { SAMPLE_LATEST, SAMPLE_POST } from "./fugue.ts";
import { sampleConfig } from "./site.ts";
import { SAMPLE_PROFILE } from "./tonic.ts";

/** Every kind with an answer that shows all it can. */
export const KIND_SAMPLES: Readonly<Record<string, unknown>> = { "tonic.profile": SAMPLE_PROFILE, "fugue.latest": SAMPLE_LATEST, "fugue.read": SAMPLE_POST };

const HOURS_3 = 3 * 3_600;

function sample(name: string, assets: PageAssets, outcome: PanelOutcome, over: Partial<PageInput> = {}): PageView {
  const kinds = Object.entries(KIND_SAMPLES);
  const p = composePage(
    pageInput({
      assets,
      accents: ["indigo", "blue", "sky", "violet", "orange"],
      head: { origin: "motif", title: name, heading: name, blocks: [{ kind: "paragraph", role: "lead", inline: [{ kind: "text", text: "A page made of parts, each from its own service." }] }] },
      kinds: panelKinds(linkPlaces(sampleConfig())),
      answer: planned(kinds.map(([kind, value]) => ({ kind, read: outcome.type === "fresh" ? { type: "answered", items: 1 } : { type: "failed" }, value }))),
      copies: outcome.type === "stale" ? new Map(kinds.map(([kind, value]) => [`key-${kind}`, { madeAt: NOW - HOURS_3, value }])) : new Map(),
      outcomeOf: () => outcome,
      ...over,
    }),
  );
  if (p.page === "not_found") throw new Error(`the sample ${name} is not found`);
  return p.view;
}

export const composedSamples = (assets: PageAssets): PageView[] => [sample("A fresh page", assets, { type: "fresh" }), sample("A page from copies", assets, { type: "stale", age_seconds: HOURS_3 }), sample("A page with parts missing", assets, { type: "note" }), sample("A page nobody could plan", assets, { type: "note" }, { answer: { type: "unplanned" } })];
