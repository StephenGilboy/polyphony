// The test Worker: classes on the package, reached over real bindings.
import { type MotifEnv, motifWorker } from "../../src/index.ts";
import { garden } from "./garden.ts";

export class GardenMotif extends motifWorker(garden) {}

const SECRET = "bed-7-secret";

/** Its manifest throws, with a value in the message and in a property. */
export class BrokenManifest extends motifWorker({
  ...garden,
  manifest: () => {
    throw Object.assign(new TypeError(SECRET), { note: SECRET });
  },
}) {}

/** Leaves half a second's work for after its answer, and says when it is done. */
export const watered = { done: false };
export class SlowMotif extends motifWorker<{ readonly tool: string }, MotifEnv, undefined, "not_watered", never>({
  ...garden,
  outcomes: ["not_watered"],
  runTool: () => ({
    result: { kind: "ok", content: [] },
    later: {
      failed: "not_watered",
      async work() {
        await new Promise((r) => setTimeout(r, 500));
        watered.done = true;
      },
    },
  }),
}) {}

/** What a Motif must not do: each of these answers with no claims checked. */
class Between extends motifWorker(garden) {
  async peek(): Promise<string> {
    return "peek";
  }
}
export class Leaky extends Between {
  get size(): string {
    return "size";
  }
  async fetch(): Promise<Response> {
    return new Response("fetch");
  }
}

export default GardenMotif;
