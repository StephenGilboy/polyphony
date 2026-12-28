// Asking again after a deploy (FU-1073). Cloudflare can go on serving a
// Worker's old version for a while after `wrangler deploy` returns ("deployment
// propagation"), so a check of what the new version says can fail on a good
// deploy. A deploy's run asks those checks again for a bounded time. The
// nightly never does: no deploy came just before it, so there a check that
// fails once is a fault. http.mjs's own repeat (FU-989) is for a route that
// isn't there yet; the two share one allowance.
import { SUITE_DEADLINE_MS, runScenarios } from "./runner.mjs";

/** How long to wait before asking again. */
export const REPEAT_EVERY_MS = 5_000;

/**
 * The checks that may be asked again: they only read (GETs that change and
 * spend nothing), and what they read is public. Any other failure is final:
 * a door that must be shut and once stood open is a fault, however briefly,
 * and a repeated sign-in, write or model call costs something. A new check
 * is final until it is named here.
 */
const SETTLES = new Set([
  "cadence.metadata",
  "fermata.metadata",
  "fugue.scope-advertised",
  "repertoire.scope-advertised",
  "tonic.scope-advertised",
  "overture.legal-pages",
  "overture.robots",
  "overture.page-heads",
  "overture.home-page",
  "overture.home-doors",
  "overture.draft-link",
  "overture.chat-page",
  "production.metadata",
  "production.legal-pages",
  "production.home-page",
  "production.home-doors",
  "production.robots",
  "production.draft-link",
  "production.page-heads",
]);
/** Every route check too, except the paths that must not be served. */
const ROUTE = /^routes\.(?!.*-outside-exact$)/;

export const settles = (id) => SETTLES.has(id) || ROUTE.test(id);
export const settlingIds = () => [...SETTLES];

/**
 * Runs the selection like runScenarios. When every failure is a check that
 * may be asked again, asks the failing ones again until they pass or
 * allowance() (ms, read after the first round) is used up. Once they pass,
 * every check that may be asked again runs once more: the old version may
 * have given the earlier passes. say(result) is told of each failure that is
 * going to be asked again. The suite's deadline covers all of it.
 * Returns { results, late, waitedMs }: late names the checks that failed at
 * some point and pass now, waitedMs is 0 when nothing was asked again.
 */
export async function runSettling(scenarios, ctx, { deadlineMs = SUITE_DEADLINE_MS, allowance, now, sleep, say = () => {} }) {
  const start = now();
  const left = () => start + deadlineMs - now();
  const byId = new Map();
  const run = async (list) => {
    for (const r of await runScenarios(list, ctx, { deadlineMs: left(), now })) byId.set(r.id, r);
  };
  const failing = () => scenarios.filter((s) => !byId.get(s.id).ok);
  await run(scenarios);
  const firstRound = now();
  const until = firstRound + allowance();
  const failed = new Set();
  let waitedMs = 0;
  let list = failing();
  while (list.length > 0 && list.every((s) => settles(s.id)) && now() + REPEAT_EVERY_MS <= until && left() > REPEAT_EVERY_MS) {
    for (const s of list) {
      if (!failed.has(s.id)) say(byId.get(s.id));
      failed.add(s.id);
    }
    await sleep(REPEAT_EVERY_MS);
    await run(list);
    list = failing();
    if (list.length === 0) {
      await run(scenarios.filter((s) => settles(s.id)));
      list = failing();
    }
    waitedMs = now() - firstRound;
  }
  const results = scenarios.map((s) => byId.get(s.id));
  return { results, late: results.filter((r) => r.ok && failed.has(r.id)).map((r) => r.id), waitedMs };
}
