// FER-0006's attack pass on staging (B1, B2, B4), run by OPS-0003's runner.
// The token chain is in scenarios.mjs; the attacks that need no token, and
// the floods, are in probes.mjs (ordered last where they say so).
import { probes } from "./probes.mjs";
import { scenarios as chain } from "./scenarios.mjs";

export const scenarios = Object.freeze([...chain, ...probes]);
