// The contract between Fermata's TokenAuthority and Cadence's reader (CAD-0003
// PR 2, review r1): Fermata's own pure tokenAnswer() output, fed to Cadence's
// readAnswer. Cadence's pool talks to a stand-in Fermata (test/fixtures/
// fermata.js), so this is the test that fails if Fermata's answer drifts from
// what Cadence reads: drift would otherwise show only as staging answering 503.
// A relative import of Fermata's pure domain module: no workspace dependency
// between the two packages (it would widen affected-only planning).
import { describe, expect, it } from "vitest";
import { LOCKED_ANSWER, UNAVAILABLE_ANSWER, tokenAnswer } from "../../../fermata/src/domain/oauth/index.ts";
import { readAnswer } from "../../src/domain/auth/answer.ts";

const VISITOR = `${"V".repeat(42)}E`;
const OWNER = `${"O".repeat(42)}E`;
// The library's Grant id: 16 characters of its alphabet.
const GRANT = "AbCd_-12EfGh3456";
const EXPIRES = 1_900_000_000;
const props = (subjectId: string, scopes: string) => ({ subjectId, kind: subjectId === OWNER ? "Owner" : "Visitor", scopes, client: { id: "https://client.example.test/meta.json", label: "Example client" }, grantId: GRANT, expiresAt: EXPIRES });
const validated = (subjectId: string, scopes: string) => ({ userId: subjectId, props: props(subjectId, scopes), scope: scopes.split(" "), expiresAt: EXPIRES });
const named = (subjectId: string) => ({ subjectId, grantId: GRANT });
/** Every Motif with a Scope is live here: D-379's narrowing is Fermata's own test; this one is about the answer's shape. */
const LIVE = ["antiphon", "arpeggio", "echo", "fugue", "repertoire", "tonic"];

describe("Fermata's tokenAnswer, read by Cadence's readAnswer", () => {
  it("a granted answer reads as granted, field for field", () => {
    const answer = tokenAnswer(validated(VISITOR, "echo:read"), named(VISITOR), false, OWNER, LIVE);
    expect(answer.ok).toBe(true);
    expect(readAnswer(answer)).toEqual({ kind: "granted", subjectId: VISITOR, grantId: GRANT, scopes: "echo:read", expiresAt: EXPIRES });
  });

  it("the Owner's answer with a Private Scope reads as granted", () => {
    const answer = tokenAnswer(validated(OWNER, "echo:read arpeggio:read_private"), named(OWNER), false, OWNER, LIVE);
    expect(readAnswer(answer)).toMatchObject({ kind: "granted", subjectId: OWNER, scopes: "echo:read arpeggio:read_private" });
  });

  it("each of Fermata's refusals reads as refused, never ill-shaped (which Cadence would answer 503)", () => {
    for (const answer of [
      tokenAnswer(null, named(VISITOR), false, OWNER, LIVE),
      tokenAnswer(validated(VISITOR, "echo:read"), null, false, OWNER, LIVE),
      tokenAnswer(validated(VISITOR, "echo:read"), named(VISITOR), true, OWNER, LIVE),
      tokenAnswer(validated(VISITOR, "echo:read arpeggio:read_private"), named(VISITOR), false, OWNER, LIVE),
      // D-379: a Grant holding a Scope of a Motif that isn't live is refused the same way.
      tokenAnswer(validated(VISITOR, "echo:read fugue:respond"), named(VISITOR), false, OWNER, ["echo", "tonic"]),
    ]) {
      expect(answer).toEqual({ ok: false });
      expect(readAnswer(answer)).toEqual({ kind: "refused" });
    }
  });

  it("Fermata's Lockdown answer reads as locked, never refused (a 401) or ill-shaped (FER-0009)", () => {
    expect(readAnswer(LOCKED_ANSWER)).toEqual({ kind: "locked" });
  });

  it("Fermata's answer for a token it couldn't check reads as unavailable, never refused (a 401) or ill-shaped (FU-880)", () => {
    expect(readAnswer(UNAVAILABLE_ANSWER)).toEqual({ kind: "unavailable" });
  });
});
