// The daily check of the backups (OPS-0005): whether every component has a
// recent copy that could be restored, read from outside Cloudflare. The
// nightly Worker can't say that it never ran, and Workers Issues may stay
// quiet about a second problem while a first is open, so this check says
// both: it goes red every day until the copies are right again (a store that
// shrank, for SHRUNK_SECONDS).
//
// It holds the public halves only, so it opens nothing. The rules are the
// backup package's own, the ones the nightly run and a restore use. Nothing it
// loads may need a build: the workflow installs packages and no more.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chooseCopy, describeCopies, indexPath, missingPart, partPath, parseVerifiers, setTime, sha256, shrunkStores, verifyIndex, BackupError } from "../../../../edge/packages/backup/src/index.ts";
import { SOURCES } from "../../../../edge/workers/backup/src/shell/night.ts";

/** Each component's stores and secrets, as its own Worker declares them. */
export const DECLARATIONS = await Promise.all(Object.keys(SOURCES).map(async (c) => (await import(`../../../../edge/workers/${c}/src/shell/backup.ts`)).backup));

/** What judging a copy needs of each. */
export const COMPONENTS = DECLARATIONS.map(describeCopies);

/** One night can fail and clear by itself (development/runbooks/restore.md); two in a row can't be ignored. */
export const STALE_SECONDS = 2 * 24 * 60 * 60;

/** How long the copy outside may take to start after the setup: it waits for a deploy, and production's for an approval. */
export const OUTSIDE_STARTS_SECONDS = 7 * 24 * 60 * 60;

/** A sharp shrink stays red this long, so a day GitHub skips doesn't hide it. */
const SHRUNK_SECONDS = 3 * 24 * 60 * 60;

/**
 * The components of each environment that have had a good nightly copy, and
 * the environments whose copies at Backblaze have started. It is in the
 * repository because nothing at either place can prove it: whoever deletes the
 * copies would delete the proof too. Listed, one with nothing there has lost
 * everything, and is never new. The deploy reads it too (losses.mjs).
 */
export const { nightly: STARTED, backblaze: STARTED_OUTSIDE } = JSON.parse(readFileSync(new URL("../started.json", import.meta.url), "utf8"));

/**
 * Copies a deploy passes over, by environment and component: what a person
 * lists when the production job can't use the copy that its plan named, which
 * only a job with the recovery key finds out (restore.md). The next plan then
 * names an older one, and the Owner approves that.
 */
export const PASSED_OVER = JSON.parse(readFileSync(new URL("../passed-over.json", import.meta.url), "utf8"));

export const NO_INDEX = "it has no index";
/** A set's time as people read it, in UTC. */
export const day = (set) => new Date(setTime(set) * 1000).toISOString().slice(0, 16).replace("T", " ");

/** Every copy of a component: its index verified, and its parts there in the size it signs for. */
export async function candidatesOf(bucket, files, environment, component, verifiers) {
  const sets = [...new Set([...files.keys()].map((k) => k.split("/")).filter(([, set = "", c]) => c === component && setTime(set) !== null).map(([, set]) => set))];
  return Promise.all(
    sets.map(async (set) => {
      const path = indexPath(set, component);
      const bytes = files.has(path) ? await bucket.get(path) : null;
      if (bytes === null) return { set, refused: NO_INDEX };
      try {
        const index = await verifyIndex(bytes, verifiers, { environment, component, set });
        const signed = new Map(index.parts.map((p, i) => [partPath(set, component, i, p.store), p.sha256]));
        // Only sizes here: the nightly run had R2 check each hash, and the copy that would be used is read whole below.
        const missing = missingPart(index, new Map([...signed].filter(([k]) => files.has(k)).map(([k, hash]) => [k, { bytes: files.get(k), sha256: hash }])));
        return missing === null ? { set, index } : { set, index, refused: missing };
      } catch (e) {
        if (!(e instanceof BackupError)) throw e;
        return { set, refused: e.message };
      }
    }),
  );
}

/** What is wrong with one component's copies, each as a sentence; none when all is well. */
async function judge(bucket, files, environment, described, verifiers, now) {
  const { component } = described;
  const candidates = await candidatesOf(bucket, files, environment, component, verifiers);
  const { chosen, passedOver } = chooseCopy(described, candidates);
  const newer = passedOver.map((p) => ` ${day(p.set)}: ${p.reason}.`).join("");
  if (chosen === null) return [`no copy of ${component} could be restored.${newer}`];
  const problems = [];
  if (now - setTime(chosen.set) > STALE_SECONDS) problems.push(`the newest copy of ${component} that could be restored is from ${day(chosen.set)} UTC.${newer}`);
  // A night that failed leaves no index. Anything else that spoils a newer copy won't clear by itself.
  else for (const p of passedOver) if (p.reason !== NO_INDEX) problems.push(`${component}'s copy from ${day(p.set)} UTC can't be used: ${p.reason}.`);
  for (const [i, p] of chosen.parts.entries()) {
    const bytes = await bucket.get(partPath(chosen.set, component, i, p.store));
    if (bytes === null || (await sha256(bytes)) !== p.sha256) problems.push(`the ${p.store} part of ${component}'s copy from ${day(chosen.set)} UTC is not what was signed.`);
  }
  const verified = candidates.flatMap((c) => (c.index === undefined || "refused" in c ? [] : [c.index])).toSorted((a, b) => (a.set < b.set ? 1 : -1));
  const [latest, ...older] = verified;
  for (const s of latest?.tooLarge ?? []) problems.push(`${component}'s last copy left out ${s}: it is too large to copy.`);
  const before = older.filter((c) => setTime(latest.set) - setTime(c.set) <= SHRUNK_SECONDS);
  for (const s of new Set(before.flatMap((c) => shrunkStores(described, c, latest)))) problems.push(`${component}'s ${s} lost more than half of what it held.`);
  return problems;
}

/**
 * One environment. `bucket` reads its copies ({ list, get }), and
 * `workerMadeAt` is when its backup Worker was first deployed, or null.
 */
export async function checkCopies({ environment, bucket, workerMadeAt, verifyingKeys, now, started = STARTED, components = COMPONENTS }) {
  const files = await bucket.list();
  const roster = started[environment] ?? [];
  const listed = roster.length > 0;
  if (!listed && files.size === 0 && workerMadeAt === null) return { problems: [], note: "its backups haven't started" };
  if (!listed && files.size === 0 && now - workerMadeAt <= STALE_SECONDS) return { problems: [], note: "its first copies are due" };
  const verifiers = await parseVerifiers(verifyingKeys);
  const problems = workerMadeAt === null ? ["the backup Worker is gone, so no more copies are made."] : [];
  const good = [];
  for (const c of components) {
    const found = await judge(bucket, files, environment, c, verifiers, now);
    problems.push(...found);
    if (found.length === 0) good.push(c.component);
  }
  // Until a component is listed, losing everything it has would look like never having started, here and to a deploy.
  const unlisted = good.filter((c) => !roster.includes(c));
  if (unlisted.length > 0 && workerMadeAt !== null && now - workerMadeAt > STALE_SECONDS) problems.push(`the nightly copies of ${unlisted.join(", ")} have started: add to ${environment}'s list in development/scripts/backup/started.json.`);
  return { problems, note: `${components.length} components checked` };
}

const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");

/** What is wrong with one copy at Backblaze, compared byte for byte (by hash) with the bucket's own; null when nothing is. */
async function wrongOutside(outside, bucket, index, component) {
  const paths = [...index.parts.map((p, i) => partPath(index.set, component, i, p.store)), indexPath(index.set, component)];
  if (paths.some((k) => !outside.has(k))) return "isn't whole at Backblaze";
  if (paths.some((k) => outside.get(k).fileRetention?.value?.mode !== "compliance")) return "isn't locked at Backblaze";
  for (const k of paths) {
    const bytes = await bucket.get(k);
    if (bytes === null || sha1(bytes) !== outside.get(k).contentSha1) return "isn't the same at Backblaze as in Cloudflare";
  }
  return null;
}

/**
 * The copy outside Cloudflare (D-399). `outside` is what B2 lists there by
 * name, `bucket` reads the copies in Cloudflare, and `setUpAt` is when the
 * setup made its keys, which only counts until the environment is listed: a
 * --rotate sets it again. Whoever holds the Worker's key can put any file there
 * under any name, or hide ours, so nothing there is taken at its word: a copy
 * counts only if Cloudflare holds the same one, signed and usable, and a file
 * that Cloudflare doesn't hold is a problem of its own.
 */
export async function checkOutside({ environment, outside, bucket, setUpAt, verifyingKeys, now, started = STARTED_OUTSIDE, components = COMPONENTS }) {
  const files = await bucket.list();
  const problems = [...outside.keys()].every((k) => files.has(k)) ? [] : ["Backblaze has files that Cloudflare doesn't: someone else may be adding them, or copies were lost from Cloudflare."];
  const listed = started.includes(environment);
  if (!listed && outside.size === 0 && now - setUpAt <= OUTSIDE_STARTS_SECONDS) return { problems, note: "its first copies at Backblaze are due" };
  const verifiers = await parseVerifiers(verifyingKeys);
  for (const described of components) {
    const { component } = described;
    let left = (await candidatesOf(bucket, files, environment, component, verifiers)).filter((c) => setTime(c.set) <= now);
    for (;;) {
      const { chosen } = chooseCopy(described, left);
      if (chosen === null || now - setTime(chosen.set) > STALE_SECONDS) {
        problems.push(`${component} has no good copy at Backblaze from the last two days.`);
        break;
      }
      const wrong = await wrongOutside(outside, bucket, chosen, component);
      if (wrong === null) break;
      // A night that failed there sent no index, which comes last, and can clear by itself.
      if (outside.has(indexPath(chosen.set, component))) problems.push(`${component}'s copy from ${day(chosen.set)} UTC ${wrong}.`);
      left = left.filter((c) => c.set !== chosen.set);
    }
  }
  if (!listed && problems.length === 0 && now - setUpAt > STALE_SECONDS) problems.push("its copies at Backblaze have started: add it to development/scripts/backup/started.json.");
  return { problems, note: `${components.length} at Backblaze` };
}
