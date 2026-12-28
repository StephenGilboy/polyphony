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
 * The checks whose failure may be asked again: they read what a public page or
 * metadata says, with GETs that change and spend nothing. Any other failure is
 * final: a door that must be shut and once stood open is a fault, however
 * briefly. A new check is final until it is named here.
 * Some of them also prove that something is refused or never offered: the
 * draft-link checks, overture.home-page, overture.chat-page and the three
 * metadata checks. The old version doesn't explain a failure of that part, so
 * it says final: true, which ends the run for any check.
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

/**
 * Checks whose failure is final but which can run twice: no sign-in, no mail,
 * no model call, nothing written. After the old version answered they run once
 * more, because it may have given their pass too. The rest are only named in
 * the run's warning.
 */
const TWICE = /^(?:access|cadence|production|reachability)\.|^routes\./;
const NONE = "none deployed";

export const settles = (id) => SETTLES.has(id) || ROUTE.test(id);
export const settlingIds = () => [...SETTLES];
export const runsTwice = (id) => settles(id) || TWICE.test(id);

/**
 * Runs the selection like runScenarios. When every failure is a check that
 * may be asked again, asks the failing ones again until they pass or
 * the time repeatUntil() gives (asked after the first round). Once they pass,
 * every check that can run twice does, the final ones too: the old version
 * may have given the earlier passes. say(result) is told of each failure that is
 * going to be asked again. The suite's deadline covers all of it.
 * Returns { results, late, unproven, waitedMs }: late names the checks that
 * failed at some point and pass now, unproven those whose one pass may be the
 * old version's, and waitedMs is 0 when nothing was asked again.
 */
export async function runSettling(scenarios, ctx, { deadlineMs = SUITE_DEADLINE_MS, repeatUntil, now, sleep, say = () => {} }) {
  const start = now();
  const left = () => start + deadlineMs - now();
  const byId = new Map();
  const run = async (list) => {
    for (const r of await runScenarios(list, ctx, { deadlineMs: left(), now })) byId.set(r.id, r);
  };
  const failing = () => scenarios.filter((s) => !byId.get(s.id).ok);
  await run(scenarios);
  const firstRound = now();
  const until = repeatUntil();
  const failed = new Set();
  let waitedMs = 0;
  const mayAsk = (s) => settles(s.id) && byId.get(s.id).final !== true;
  let list = failing();
  while (list.length > 0 && list.every(mayAsk) && now() + REPEAT_EVERY_MS <= until && left() > REPEAT_EVERY_MS) {
    for (const s of list) {
      if (!failed.has(s.id)) say(byId.get(s.id));
      failed.add(s.id);
    }
    await sleep(REPEAT_EVERY_MS);
    await run(list);
    list = failing();
    if (list.length === 0) {
      await run(scenarios.filter((s) => runsTwice(s.id)));
      list = failing();
    }
    waitedMs = now() - firstRound;
  }
  const results = scenarios.map((s) => byId.get(s.id));
  return { results, late: results.filter((r) => r.ok && failed.has(r.id)).map((r) => r.id), unproven: waitedMs > 0 ? results.filter((r) => r.ok && r.detail !== NONE && !runsTwice(r.id)).map((r) => r.id) : [], waitedMs };
}
