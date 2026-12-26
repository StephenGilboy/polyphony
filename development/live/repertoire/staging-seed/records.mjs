// Staging's seed as stored Records (REP-0007): the sample Lessons in
// lessons.json taken through repertoire-core's own path (propose, approval,
// publish with the hash the Approval shows, index_row), so a seeded Lesson
// is byte for byte what an approved one is. Never repertoire.import, which
// refuses synthetic Lessons (D-349).
//
// The binding is passed in: the deploy uses its Node entry (seed.mjs), the
// Worker's tests its workerd one. Ids come from fixed random bits and the
// day is fixed, so every run makes the same bytes.

/** The environment the samples are made for: the core refuses synthetic Lessons in production. */
const ENVIRONMENT = "staging";

/** Nothing on published Lessons, as propose takes it: every sample's Source label and site is one the config names. */
const NOTHING_USED = { themes: [], labels: [], sites: [] };

/** No Source label or site in use: every sample's is one the config names. */
const NO_LABELS = { used: [], public: [], used_sites: [], public_sites: [] };

function ok(step, n, r) {
  if (!r.ok) throw new Error(`staging seed: sample Lesson ${n + 1}: ${step} refused: ${JSON.stringify(r.error)}`);
  return r.value;
}

/** Each sample as { id, record, indexed }, in order: a Lesson comes after those it supersedes. */
export function seedRecords(repertoire, config, samples) {
  const made = [];
  for (const [n, sample] of samples.lessons.entries()) {
    const context = { client_id: "staging-seed", client_name: "Staging seed", environment: ENVIRONMENT, made_by: "import", random: sample.random, today: samples.today, tool_names: [] };
    const links = sample.supersedes ?? [];
    const linked = links.map((l) => made[l.lesson].record);
    const text = JSON.stringify({ ...sample.proposal, supersedes: links.map((l) => ({ id: made[l.lesson].id, kind: l.kind })) });
    const proposed = ok("propose", n, repertoire.propose(config, text, linked, NOTHING_USED, context));
    const shown = ok("approval", n, repertoire.approval(config, proposed.stored, sample.audience, linked, NO_LABELS, ENVIRONMENT));
    // No sample touches a security control, and each Source label and site is the config's, so nothing is ever ticked.
    const published = ok("publish", n, repertoire.publish(config, proposed.stored, sample.audience, { hash: shown.hash, security: false, source: false, sites: [] }, linked, NO_LABELS, context));
    made.push({ id: published.id, record: published.stored_record, indexed: ok("index_row", n, repertoire.indexRow(published.stored_record, ENVIRONMENT)) });
  }
  return made;
}
