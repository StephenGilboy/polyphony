// One pass over the package on the shared fixtures, giving plain answers:
// the Workers pool and the Node entry each run it and must give the
// committed scenario-expected.json (FUG-0002 acceptance 1: callable in
// workerd and in Node, with the same answers).
import * as f from "@polyphony/fugue";
import {
  CHAT_SENDER,
  CONFIG_TEXT,
  CONSTRUCTIVE,
  CURSOR_KEYS,
  DUPLICATE_KEY_SECRET,
  FIRST_POST,
  NOTE_TEXT,
  NOW,
  NO_ANSWERS,
  OPEN_FACTS,
  SAFE,
  contentHash,
  noteEntry,
  responseText,
  row,
  stagingIndexText,
} from "./fugue.ts";

function v<T>(r: f.Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

export async function scenario(): Promise<Record<string, unknown>> {
  const config = v(f.loadConfig(CONFIG_TEXT));
  const index = v(f.acceptVerifiedPostIndex(await stagingIndexText(), "staging"));
  const keys = v(f.createKeys(DUPLICATE_KEY_SECRET, CURSOR_KEYS));
  const accepted = v(f.acceptResponse(index, "first-post", FIRST_POST, responseText("Hi."), CHAT_SENDER, "chat_send_card", keys, config));
  const gate = v(f.moderationGate(OPEN_FACTS, accepted.sender_key, config));
  const q = v(f.latestQuery(undefined, NOW, "staging", keys, config));
  return {
    index: index.index,
    post: v(f.acceptPost(index, "first-post", FIRST_POST)),
    // The duplicate key is an HMAC under a test key: the committed file holds
    // only its shape (the native tests pin its value), so no key-like string
    // is committed for the secret scan to flag.
    accepted: { ...accepted, duplicate_key: /^[0-9a-f]{64}$/.test(accepted.duplicate_key) ? "64 hex digits" : accepted.duplicate_key },
    runModels: gate.run_models,
    decision: v(f.moderate(gate.gate, accepted.sender_key, SAFE, CONSTRUCTIVE)),
    query: { range: q.range, limit: q.limit, restarted: q.restarted },
    page: v(f.latestPage(q.query, [4, 3, 2, 1].map(noteEntry), index)),
    append: v(f.feedAppend(index, [{ slug: "first-post", feed_revision: 2 }], [{ id: "n1", at: NOW - 10 }], [], undefined, NOW)),
    publicPost: v(f.publicPost(index, "first-post", FIRST_POST, { ...NO_ANSWERS, featured: [row("A useful thought.")] }, config)),
    markdown: [v(f.textMarkdown(index, "first-post", FIRST_POST)), v(f.noteMarkdown(NOTE_TEXT, config))],
    indexEntry: v(f.indexEntry(index, "first-post", await contentHash(FIRST_POST), FIRST_POST, "use_default", config)),
    generations: [v(f.nextIndexGeneration(index)), v(f.nextIndexGeneration())],
    error: f.checkPost("{"),
  };
}
