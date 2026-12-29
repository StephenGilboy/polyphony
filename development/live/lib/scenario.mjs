// The live check scenario record (OPS-0003). A component's folder,
// development/live/<component>/, has an index.mjs exporting `scenarios`, a
// list of plain objects of this shape (development/live/README.md):
//   id            "<component>.<name>", lower-case words and hyphens
//   title         Given/When/Then words
//   boundary      the threat model's B-row it replays
//   environments  ["staging"], ["production"] or both
//   needs         [] or any of NEEDS
//   targets(ctx)  optional: what it would check; [] means nothing is
//                 deployed to check, reported "none deployed" before needs
//   run(ctx)      resolves { ok, detail }: detail is status codes, header
//                 names and fixed words only, never a body or header value.
//                 A failure may add final: true: the version
//                 before a deploy doesn't explain it, so it is never asked
//                 again (settle.mjs)
export const NEEDS = ["access", "workers-dev", "production-host"];
export const ENVIRONMENTS = ["staging", "production"];
const ID = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** An error whose message is fixed words only, safe to report as it is. */
export class LiveCheckError extends Error {
  constructor(message) {
    super(message);
    this.name = "LiveCheckError";
  }
}

/** The problems with a scenario record (none: it is well formed). */
export function scenarioProblems(s) {
  const p = [];
  if (s === null || typeof s !== "object") return ["not an object"];
  if (typeof s.id !== "string" || !ID.test(s.id)) p.push("id must be <component>.<name>");
  if (typeof s.title !== "string" || s.title.trim() === "") p.push("title is missing");
  if (typeof s.boundary !== "string" || !/^B[0-9]+$/.test(s.boundary)) p.push("boundary must be a threat-model B-row");
  if (!Array.isArray(s.environments) || s.environments.length === 0 || !s.environments.every((e) => ENVIRONMENTS.includes(e))) p.push(`environments must be some of ${ENVIRONMENTS.join(", ")}`);
  if (!Array.isArray(s.needs) || !s.needs.every((n) => NEEDS.includes(n))) p.push(`needs must be some of ${NEEDS.join(", ")}`);
  if (s.targets !== undefined && typeof s.targets !== "function") p.push("targets must be a function");
  if (typeof s.run !== "function") p.push("run must be a function");
  return p;
}

export const componentOf = (id) => id.split(".")[0];
