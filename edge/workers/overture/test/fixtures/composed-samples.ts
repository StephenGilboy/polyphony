// The sample composed pages (OVT-0010) for the a11y testkit and the markup
// check: each Panel kind as a fresh answer, as a stale Copy and as its
// note, a page that shows the general line (D-395), and a home page from a
// Fugue Page, with every presentation rule (OVT-0011), and one with a
// headline and doors (OVT-0017). Then a Post's own page (FUG-0010): with
// every kind of Block, from a stale Copy, with no heading, and as a 503;
// and the list of Posts, with rows, from a Copy, without a Post and as a 503.
// The first page has the links to the Posts.
// A page's title names its sample, since titles must differ.
import type { PanelOutcome } from "@polyphony/counterpoint";
import { linkPlaces } from "../../src/domain/chat/places.ts";
import { readPageText } from "../../src/domain/compose/own.ts";
import { type PageInput, composePage } from "../../src/domain/compose/page.ts";
import { panelKinds } from "../../src/domain/compose/panels/index.ts";
import type { PageAssets, PageView } from "../../src/domain/home.ts";
import { NOW, pageInput, planned } from "./compose.ts";
import { SAMPLE_ARTICLE, SAMPLE_LATEST, SAMPLE_POST, latest, paragraph, post, readPost } from "./fugue.ts";
import { SAMPLE_HOME, SAMPLE_NEWCOMERS, panelItem, textItem, p } from "./fugue-page.ts";
import { OFFERED, fromCopy, postView, postsView } from "./posts.ts";
import { SAMPLE_LINKS, sampleConfig } from "./site.ts";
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

const NUMBERS = [{ value: "12", label: "changes merged" }, { value: "1,234", label: "automatic tests on the core rules" }, { value: "56", label: "decisions written down, with reasons" }];

/** The sample home Page, with a Panel and text that goes on after it. */
function home(assets: PageAssets): PageView {
  const places = linkPlaces(sampleConfig());
  const page = readPageText({ ...SAMPLE_HOME, body: { ...SAMPLE_HOME.body, blocks: [...SAMPLE_HOME.body.blocks, panelItem("fugue.latest"), textItem(p("That is all for now."))] } }, places);
  if (page === null) throw new Error("the sample home is not a Page");
  const title = "A home page from Fugue";
  return sample(title, assets, { type: "fresh" }, {
    head: { origin: "config", title, heading: title, blocks: [] },
    links: SAMPLE_LINKS,
    own: page.own.map((items) => ({ origin: "motif", items })),
    numbers: NUMBERS,
    answer: planned(["own", "site.numbers", "own", { kind: "fugue.latest", read: { type: "answered", items: 1 }, value: SAMPLE_LATEST }, "own"]),
  });
}

/** The newcomers' home Page: the site's name over a headline, three doors, and the MCP URL lower down. */
function newcomers(assets: PageAssets): PageView {
  const page = readPageText(SAMPLE_NEWCOMERS, linkPlaces(sampleConfig()));
  if (page === null) throw new Error("the newcomers' sample is not a Page");
  // The testkit wants the h1's words in the title, so this Page is titled after its headline. The Owner's own is titled with the site's name (D-455).
  const title = "Look around, or ask me something. - Example Site";
  return sample(title, assets, { type: "fresh" }, {
    head: { origin: "motif", title, heading: "Example Site", blocks: [] },
    links: SAMPLE_LINKS,
    own: page.own.map((items) => ({ origin: "motif", items })),
    numbers: NUMBERS,
    answer: planned(["own", "site.numbers", "own", "site.mcp_url"]),
  });
}

export const composedSamples = (assets: PageAssets): PageView[] => [sample("A fresh page", assets, { type: "fresh" }, { flags: OFFERED, kinds: panelKinds(linkPlaces(sampleConfig()), true) }), sample("A page from copies", assets, { type: "stale", age_seconds: HOURS_3 }), sample("A page with parts missing", assets, { type: "note" }), sample("A page nobody could plan", assets, { type: "note" }, { answer: { type: "unplanned" } }), home(assets), newcomers(assets)];

export function postSamples(assets: PageAssets): PageView[] {
  const over = { assets, accents: ["indigo", "blue", "sky", "violet", "orange"] };
  return [
    postView(SAMPLE_ARTICLE, over),
    postView(null, { ...over, ...fromCopy(readPost([...SAMPLE_POST.body.blocks], { title: "A post from a copy" }), HOURS_3) }),
    postView(readPost([{ kind: "text", text: { nodes: [paragraph("Only words, and nothing to cut them at.")] } }], { title: "A post with no heading and a rather long title that has to wrap at phone width" }), over),
    postView(null, over),
  ];
}

/** Their site names differ, since titles must. */
export function listSamples(assets: PageAssets): PageView[] {
  const on = (siteName: string) => ({ assets, siteName, accents: ["indigo", "blue", "sky", "violet", "orange"] });
  const rows = latest(
    post({ slug: "waiting", title: "A page that never waits for its slowest part", summary: "What a home page should do when one of the things it shows is asleep, and why the answer is a deadline.", feed_at: "2026-12-18T09:30:00Z" }),
    post({ slug: "one-long-word", title: `A title with one word that a phone can't fit, ${"word".repeat(20)}`, summary: `And a summary with another: ${"word".repeat(20)}` }),
    post(),
  );
  return [postsView(rows, on("Example Site")), postsView(null, { ...on("A Site From A Copy"), ...fromCopy(latest(post()), HOURS_3, "fugue.latest") }), postsView(latest(), on("A Site With No Posts Listed")), postsView(null, on("A Site Whose Posts Can't Load"))];
}
