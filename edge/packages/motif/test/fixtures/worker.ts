// The test Worker: classes on the package, reached over real bindings.
import { motifWorker } from "../../src/index.ts";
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
