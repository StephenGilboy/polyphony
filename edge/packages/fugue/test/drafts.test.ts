// FUG-0004 PR 2, in the Workers runtime: the Owner's drafts through
// @polyphony/fugue. The draft check, the diff and the Owner check are
// fugue-core's; these tests check the package reaches them, refuses what it
// can't copy in, and echoes no value from a refused draft.
import { checkDraft, isOwner, limits, postDiff } from "@polyphony/fugue";
import { describe, expect, it } from "vitest";
import { FIRST_POST, NOW, contentHash, hash43, postText } from "./fixtures/fugue";
import { errorOf, rules, value, world } from "./helpers";

/** Made-up, shaped like an Ed25519 JWK's `d`: 43 base64url characters. */
const OWN = `Own${"q".repeat(40)}`;

function withText(text: string): string {
  const v = JSON.parse(FIRST_POST) as { blocks: { text?: string }[] };
  v.blocks[0] = { kind: "text", text } as { text: string };
  return JSON.stringify(v);
}

describe("security: a refused draft names a path and a rule, never the value", () => {
  it("given the run's own credential in a draft, then run_credential, and the credential is in no part of the answer", async () => {
    const { config } = await world();
    const r = checkDraft(withText(`The key is ${OWN}`), "staging", NOW, OWN, config);
    expect(rules(r)).toEqual(["run_credential"]);
    expect(JSON.stringify(r)).not.toContain(OWN);
  });

  it("given no credential passed (a missing secret), then the other nets still refuse a long opaque run", async () => {
    const { config } = await world();
    expect(rules(checkDraft(withText(`The key is ${OWN}`), "staging", NOW, "", config))).toEqual(["long_opaque_run"]);
  });

  it("given an email address in a draft, then it is refused and not echoed", async () => {
    const { config } = await world();
    const r = checkDraft(withText("Write to someone@example.com today."), "staging", NOW, "", config);
    expect(errorOf(r).type).toBe("Refused");
    expect(JSON.stringify(r)).not.toContain("someone@example.com");
  });

  it("given a credential or text over its cap, then the core's too_large before anything is copied in", async () => {
    const { config } = await world();
    expect(errorOf(checkDraft(FIRST_POST, "staging", NOW, "q".repeat(44), config)).type).toBe("TooLarge");
    const cap = limits().bytes.check_draft?.text ?? 0;
    expect(cap).toBeGreaterThan(0);
    expect(errorOf(checkDraft("x".repeat(cap + 1), "staging", NOW, "", config)).type).toBe("TooLarge");
  });

  it("given a time that isn't a whole number of seconds, or a forged config handle, then malformed", async () => {
    const { config } = await world();
    expect(errorOf(checkDraft(FIRST_POST, "staging", 1.5, "", config)).type).toBe("MalformedInput");
    expect(errorOf(checkDraft(FIRST_POST, "staging", NOW, "", { ...config })).type).toBe("MalformedInput");
  });

  it("given a Subject, then only the configured Owner is the Owner", async () => {
    const { config } = await world();
    expect(value(isOwner(`${"O".repeat(42)}A`, config))).toBe(true);
    expect(value(isOwner(hash43("V"), config))).toBe(false);
    expect(errorOf(isOwner("not a subject", config)).type).toBe("WireShape");
  });

  it("given a served text that isn't the listed version, then the core refuses the diff", async () => {
    const { config, index } = await world();
    const changed = FIRST_POST.replace("A first post", "Changed in storage");
    expect(rules(postDiff(index, changed, FIRST_POST, "staging", NOW, "", config))).toEqual(["hash_mismatch"]);
  });
});

describe("acceptance: a checked draft and its diff against what is listed", () => {
  it("given an accepted draft, then its slug, its canonical text and the text's SHA-256 as its version", async () => {
    const { config } = await world();
    const d = value(checkDraft(FIRST_POST, "staging", NOW, OWN, config));
    expect(d.slug).toBe("first-post");
    expect(d.version).toBe(await contentHash(d.text));
    expect(value(checkDraft(d.text, "staging", NOW, OWN, config))).toEqual(d);
  });

  it("given no index, a slug the index doesn't list, the listed version, or a revision, then new, new, same and revision", async () => {
    const { config, index } = await world();
    expect(value(postDiff(undefined, "", FIRST_POST, "staging", NOW, "", config)).status).toBe("new");
    expect(value(postDiff(index, "", postText("third-post", 1), "staging", NOW, "", config)).status).toBe("new");
    expect(value(postDiff(index, FIRST_POST, FIRST_POST, "staging", NOW, "", config)).status).toBe("same");
    const revised = JSON.parse(withText("Other words.")) as { revision: number };
    revised.revision = 3;
    const diff = value(postDiff(index, FIRST_POST, JSON.stringify(revised), "staging", NOW, "", config));
    expect(diff.status).toBe("revision");
    expect(diff.blocks[0]).toMatchObject({ change: "changed", was: 0, at: 0 });
  });
});
