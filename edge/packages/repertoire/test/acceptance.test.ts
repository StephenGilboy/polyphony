// REP-0002 PR 5 acceptance, in the Workers runtime: the package's public
// surface is the committed list below and nothing raw is reachable from it.
// A change to the list is a reviewed change.
import * as repertoire from "@polyphony/repertoire";
import { describe, expect, it } from "vitest";
import { CALLER, CHAT, CONFIG, CONTEXT, DRAFT, HASH, IDS, IN_USE, LABELS, LOCAL, PROPOSAL, RECORDS, SKETCHES, STORED_PROPOSAL, STORED_RECORD, TODAY } from "./helpers";

/** The package's public runtime names (types aside). */
const PUBLIC_NAMES = [
  "addSketch",
  "approval",
  "approvalForm",
  "audienceChange",
  "checkConfig",
  "closeToAgents",
  "decline",
  "duplicateWords",
  "framedLessons",
  "framedLookup",
  "framedProposal",
  "indexRow",
  "lessons",
  "limits",
  "lookup",
  "myProposal",
  "proposalSummary",
  "proposalView",
  "propose",
  "publish",
  "rewiden",
  "searchScope",
  "searchWords",
  "sketchExpired",
  "sketches",
  "themes",
  "withdraw",
];

/** Every object and function reachable from `roots`: own properties (getters read), prototypes, and what zero-argument functions answer. */
function reachable(...roots: unknown[]): { values: unknown[]; keys: string[] } {
  const seen = new Set<unknown>();
  const keys = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const v = queue.shift();
    if (v === null || (typeof v !== "object" && typeof v !== "function") || seen.has(v)) continue;
    if (v === Object.prototype || v === Function.prototype || v === Array.prototype) continue;
    seen.add(v);
    for (const key of Reflect.ownKeys(v)) {
      keys.add(String(key));
      const d = Reflect.getOwnPropertyDescriptor(v, key);
      if (d === undefined) continue;
      if ("value" in d) queue.push(d.value);
      if (d.get) {
        try {
          queue.push(d.get.call(v));
        } catch {
          // A getter that refuses this receiver gives nothing.
        }
      }
    }
    queue.push(Object.getPrototypeOf(v));
    if (typeof v === "function" && v.length === 0) {
      try {
        queue.push(Reflect.apply(v, undefined, []));
      } catch {
        // Refused.
      }
    }
  }
  return { values: [...seen], keys: [...keys] };
}

describe("the package's public surface", () => {
  it("is exactly the committed list of names", () => {
    expect(Object.keys(repertoire).sort()).toEqual(PUBLIC_NAMES);
  });

  it("reaches no WASM memory, module or instance, and no __wbindgen_ or __wbg_ name, from the package or anything it answers", () => {
    const answers = [
      repertoire.limits(),
      repertoire.checkConfig(CONFIG, LOCAL),
      repertoire.themes(CONFIG, [], LOCAL),
      repertoire.lessons(CHAT, IDS, RECORDS, TODAY, LOCAL),
      repertoire.lookup(CHAT, IDS[0] ?? "", RECORDS, LOCAL),
      repertoire.searchWords("gate baseline"),
      repertoire.indexRow(RECORDS[0] ?? "", LOCAL),
      repertoire.searchScope(CALLER),
      repertoire.framedLessons(CONFIG, CALLER, IDS, RECORDS, TODAY, LOCAL),
      repertoire.framedLookup(CONFIG, CALLER, IDS[0] ?? "", RECORDS, TODAY, LOCAL),
      repertoire.addSketch(CONFIG, DRAFT, CONTEXT),
      repertoire.sketches(SKETCHES, LOCAL),
      repertoire.sketchExpired(TODAY, TODAY),
      repertoire.propose(CONFIG, PROPOSAL, [], IN_USE, CONTEXT),
      repertoire.myProposal(CONFIG, STORED_PROPOSAL, IN_USE, LOCAL),
      repertoire.closeToAgents([STORED_PROPOSAL], [], LOCAL),
      repertoire.proposalSummary(CONFIG, STORED_PROPOSAL, [], [], IN_USE, [], LOCAL),
      repertoire.duplicateWords(STORED_PROPOSAL, LOCAL),
      repertoire.framedProposal(CONFIG, STORED_PROPOSAL, [], IN_USE, LOCAL),
      repertoire.decline(STORED_PROPOSAL, "not_now", LOCAL),
      repertoire.approvalForm(CONFIG, [STORED_PROPOSAL], [], IN_USE, IN_USE, { made_by: "import", agents: [] }, LOCAL),
      repertoire.audienceChange(CONFIG, STORED_RECORD, "owner", IN_USE, LOCAL),
      repertoire.proposalView(STORED_PROPOSAL, LOCAL),
      repertoire.approval(CONFIG, STORED_PROPOSAL, "public", [], LABELS, LOCAL),
      repertoire.publish(CONFIG, STORED_PROPOSAL, "public", { hash: HASH, security: false, source: false, sites: [] }, [], LABELS, CONTEXT),
      repertoire.withdraw(STORED_RECORD, "privacy", TODAY, LOCAL),
      repertoire.checkConfig(1 as unknown as string, LOCAL),
    ];
    expect(answers.map((r) => ("ok" in r ? r.ok : true))).toEqual([...answers.map(() => true).slice(1), false]);
    const { values, keys } = reachable(repertoire, ...answers);
    expect(values.length).toBeGreaterThan(50);
    for (const v of values) {
      expect(v instanceof WebAssembly.Memory || v instanceof WebAssembly.Module || v instanceof WebAssembly.Instance).toBe(false);
    }
    expect(keys.filter((k) => k.startsWith("__wbindgen") || k.startsWith("__wbg"))).toEqual([]);
  });

  it("gives every answer frozen, so a caller can't edit what a later call reads", () => {
    const r = repertoire.lessons(CHAT, IDS, RECORDS, TODAY, LOCAL);
    expect(Object.isFrozen(r)).toBe(true);
    if (r.ok) {
      expect(Object.isFrozen(r.value)).toBe(true);
      expect(Object.isFrozen(r.value.found)).toBe(true);
    }
  });
});

describe("security: a Worker that imports the raw WASM bindings", () => {
  it("can't: the package exports only its checked API", async () => {
    const path = "@polyphony/repertoire/wasm/repertoire_wasm.js";
    await expect(import(/* @vite-ignore */ path)).rejects.toThrow();
  });
});
