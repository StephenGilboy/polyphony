// What decides the chat model's requests, beside the adapter and cases.json
// (OVT-0019). Sonometer digests these files, so a run is worth less once one of
// them has changed. It can't see the limits, which are no file. test/node/
// sonometer.test.ts follows the adapter's imports and holds both lists to them.

const overture = (names: string) => names.trim().split(/\s+/).map((name) => `edge/workers/overture/${name}`);

export const FILES: readonly string[] = [
  "development/scripts/environments/lib/jsonc.mjs",
  "edge/packages/counterpoint/src/index.ts",
  "edge/packages/counterpoint/src/runtime.ts",
  "edge/packages/testkit/src/evals/cases.ts",
  "edge/packages/tonic/src/domain/args.ts",
  "edge/packages/tonic/src/domain/manifest.ts",
  "edge/packages/tonic/src/domain/search/rank.ts",
  "edge/packages/tonic/src/domain/search/tokenise.ts",
  "edge/packages/tonic/src/domain/tools.ts",
  "edge/packages/wasm-runtime/src/index.ts",
  "edge/workers/cadence/src/domain/limits.ts",
  "edge/workers/cadence/src/domain/listing.ts",
  // Read, not imported: which Motifs production's chat reaches.
  "edge/workers/cadence/wrangler.jsonc",
  "edge/workers/motif-fugue/src/domain/manifest.ts",
  "edge/workers/motif-repertoire/src/domain/manifest.ts",
  ...overture(`
    evals/cases.ts
    evals/motifs.ts
    evals/preflight.ts
    evals/site.json
    evals/site.ts
    evals/sonometer/adapter.ts
    evals/sonometer/files.ts
    evals/sonometer/shipped.ts
    evals/sonometer/turn.ts
    evals/text.ts
    evals/tools.ts
    evals/wasm-hooks.ts
    src/domain/chat/answers.ts
    src/domain/chat/cap.ts
    src/domain/chat/history.ts
    src/domain/chat/limits.ts
    src/domain/chat/loop.ts
    src/domain/chat/models.ts
    src/domain/chat/prompt.ts
    src/domain/chat/public.ts
    src/domain/chat/shorten.ts
    src/domain/chat/sse.ts
    src/domain/home.ts
    src/shell/chat/converse.ts
    test/fixtures/chat.ts
  `),
  // Not imported: evals/sonometer/turn.ts follows its order.
  "edge/workers/overture/src/shell/chat/turn.ts",
];

const PAGE = "the home page's own: the chat takes one constant from home.ts";
const SEARCH = "Tonic's search at work: the Tools' descriptions take only its limits, from the files that import this one";
const BUILT = "built and not in git: the list of Tools, which is all it decides, stands in every recorded request";
/** Imported, and not listed, with the reason. The test follows imports in double quotes only, and no file that is read: list one of those by hand, as Cadence's wrangler.jsonc is. What they import isn't followed. */
export const NOT_LISTED: Readonly<Record<string, string>> = {
  "edge/packages/counterpoint/wasm/counterpoint_wasm.js": BUILT,
  "edge/packages/counterpoint/wasm/counterpoint_wasm_bg.wasm": BUILT,
  "edge/packages/tonic/src/domain/fold.ts": SEARCH,
  "edge/packages/tonic/src/domain/order.ts": SEARCH,
  "edge/packages/tonic/src/domain/text.ts": SEARCH,
  "edge/workers/overture/src/domain/accents.ts": PAGE,
  "edge/workers/overture/src/domain/compose/page.ts": PAGE,
};
