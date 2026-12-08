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
  INDEX_KEYS,
  contentHash,
  noteEntry,
  noteRow,
  responseText,
  row,
  signedStagingIndex,
} from "./fugue.ts";

function v<T>(r: f.Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

/** The signed index with its signature's first character changed. */
function flipSignature(signed: string): string {
  const at = signed.lastIndexOf(".") + 1;
  return signed.slice(0, at) + (signed[at] === "A" ? "B" : "A") + signed.slice(at + 1);
}

export async function scenario(): Promise<Record<string, unknown>> {
  const config = v(f.loadConfig(CONFIG_TEXT));
  const indexKeys = v(await f.createIndexVerifyingKeys(INDEX_KEYS));
  const index = v(await f.verifyPostIndex(await signedStagingIndex(), indexKeys, "staging", 0));
  const notes = await Promise.all([4, 3, 2, 1].map((n) => noteRow(`n${n}`)));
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
    page: v(f.latestPage(q.query, [4, 3, 2, 1].map(noteEntry), index, [], notes)),
    append: v(f.feedAppend(index, [{ slug: "first-post", feed_revision: 2 }], [{ id: "n1", at: NOW - 10 }], [], undefined, NOW)),
    publicPost: v(f.publicPost(index, "first-post", FIRST_POST, { ...NO_ANSWERS, featured: [row("A useful thought.")] }, config)),
    markdown: [v(f.textMarkdown(index, "first-post", FIRST_POST)), v(f.noteMarkdown(NOTE_TEXT, config))],
    indexEntry: v(f.indexEntry(index, "first-post", await contentHash(FIRST_POST), FIRST_POST, "use_default", config)),
    generations: [v(f.nextIndexGeneration(index)), v(f.nextIndexGeneration())],
    error: f.checkPost("{"),
    // FUG-0003: the floor, search, and a refused signature.
    atLeast: [f.indexAtLeast(index, 3), f.indexAtLeast(index, 4)],
    searchWords: v(f.searchWords('plain "words"')),
    searchSync: v(f.searchSync(index, undefined, [], config)),
    postSearchText: v(f.postSearchText(index, "first-post", FIRST_POST)),
    noteSearchSync: v(f.noteSearchSync(undefined, [{ id: "n1", body_sha256: notes[3]!.body_sha256, published: true }], [], config)),
    search: v(f.searchPage([{ kind: "note", key: "n1", version: notes[3]!.body_sha256 }], index, [], notes, config)),
    badSignature: await f.verifyPostIndex(flipSignature(await signedStagingIndex()), indexKeys, "staging", 0),
  };
}
