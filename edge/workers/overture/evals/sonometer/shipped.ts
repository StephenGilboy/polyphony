// The adapter with production's Tools and the tests' sample limits (OVT-0019).
// Needs Counterpoint's WASM (wasm-hooks.ts).
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseLimits } from "../../src/domain/chat/limits.ts";
import { SAMPLE_LIMITS } from "../../test/fixtures/chat.ts";
import { CHAT_SETTING, type Env, takeSetting } from "../preflight.ts";
import { silentTools } from "../site.ts";
import { productionTools } from "../tools.ts";
import { type Adapter, adapterFor } from "./adapter.ts";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..", "..");

/**
 * Only the word `sample` is taken. Sonometer prints how many tokens a dry run
 * counted, and from that the real output limit could be worked out (D-428). A
 * live run, which needs the real limits, is a later story's.
 */
export function shipped(env: Env): Adapter {
  if (takeSetting(env) !== "sample") throw new Error(`Set ${CHAT_SETTING}=sample. Only dry runs with the tests' sample limits work here, and the real setting is refused, because the output of a run would give a limit away (evals/README.md).`);
  const limits = parseLimits(SAMPLE_LIMITS);
  if (limits === null) throw new Error("the tests' sample limits don't parse");
  const tools = productionTools(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
  const silent = silentTools(tools.map((t) => t.name));
  if (silent.length > 0) throw new Error(`evals/site.json has no answer for ${silent.join(", ")}`);
  return adapterFor(tools, limits);
}
