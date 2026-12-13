// TON-0007 PR 2: the Owner's Tools in Tonic's domain. Their names and the
// tonic:write Scope, their arguments (a 260 KiB bound on a draft, a document
// given as a JSON object), the draft check (TON-0001's parser, then the
// secret-pattern net) and the answers: the diff against the current
// version, a refusal by path and rule, and the stored versions newest first.
// Every token-shaped value is assembled at run time from parts.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { canonicalBytes, parseProfileDocument } from "../src/domain/parse.ts";
import { tonicManifest } from "../src/domain/manifest.ts";
import {
  MAX_DRAFT_ARGS_BYTES,
  checkDraft,
  draftAnswer,
  parseOwnerArgs,
  refusedDraftAnswer,
  refusedWriteAnswer,
  showDraftAnswer,
  versionsAnswer,
  writeAnswer,
} from "../src/domain/owner.ts";
import type { ProfileDocument, ProfileVersion } from "../src/domain/profile.ts";
import { OWNER_TOOLS, SCOPE, TONIC_TOOLS, WRITE_SCOPE, isOwnerTool } from "../src/domain/tools.ts";
import { sample, withValue } from "./helpers.ts";

const V1 = `${"A".repeat(42)}A` as ProfileVersion;
const V2 = `${"B".repeat(42)}A` as ProfileVersion;
const V3 = `${"C".repeat(42)}A` as ProfileVersion;

function doc(d: unknown = sample()): ProfileDocument {
  const r = parseProfileDocument(JSON.stringify(d));
  if (!r.ok) throw new Error(`${r.error.path}:${r.error.rule}`);
  return r.document;
}

function bodyOf(r: ReturnType<typeof draftAnswer>): Record<string, unknown> {
  if (r.kind !== "ok") throw new Error(JSON.stringify(r));
  return JSON.parse(r.content[0]?.text ?? "") as Record<string, unknown>;
}

describe("the Owner's Tools in the manifest", () => {
  it("lists tonic.draft_profile, tonic.show_draft and tonic.profile_versions after the read Tools, each requiring tonic:write", () => {
    const m = tonicManifest(CONTRACT_VERSION);
    expect(WRITE_SCOPE).toBe("tonic:write");
    expect(m.tools.map((t) => t.name)).toEqual([...TONIC_TOOLS, ...OWNER_TOOLS]);
    for (const t of m.tools) expect(t.required_scope, t.name).toBe(isOwnerTool(t.name) ? WRITE_SCOPE : SCOPE);
  });

  it("tonic.draft_profile takes one required object, document, and is a write that replaces only the draft; the other two only read", () => {
    const m = tonicManifest(CONTRACT_VERSION);
    const draft = m.tools.find((t) => t.name === "tonic.draft_profile");
    expect(draft?.input_schema).toEqual({ type: "object", properties: { document: { type: "object" } }, required: ["document"], additionalProperties: false });
    expect(draft?.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    for (const name of ["tonic.show_draft", "tonic.profile_versions"]) {
      const t = m.tools.find((x) => x.name === name);
      expect(t?.input_schema).toEqual({ type: "object", properties: {}, additionalProperties: false });
      expect(t?.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
  });

  it("no read Tool is an Owner Tool, and no Owner Tool parses as a read Tool's arguments", () => {
    for (const t of TONIC_TOOLS) expect(isOwnerTool(t)).toBe(false);
    const valid: Record<string, unknown> = {
      "tonic.draft_profile": { document: sample() },
      "tonic.publish_profile": { version: V1, replaces: null },
      "tonic.rollback_profile": { version: V1, replaces: V2 },
      "tonic.withdraw_version": { version: V1 },
    };
    for (const t of OWNER_TOOLS) expect(parseOwnerArgs(t, valid[t] ?? {}).ok, t).toBe(true);
    expect(parseOwnerArgs("tonic.profile", {}).ok).toBe(false);
  });
});

describe("the Owner's Tools' arguments", () => {
  it("a draft's document is a JSON object, serialised for the parser", () => {
    const d = sample();
    const r = parseOwnerArgs("tonic.draft_profile", { document: d });
    expect(r).toEqual({ ok: true, value: { tool: "tonic.draft_profile", text: JSON.stringify(d) } });
  });

  it("refuses a document that is a string, an array or missing, any other key, and arguments to the Tools that take none", () => {
    for (const args of [{ document: JSON.stringify(sample()) }, { document: [] }, { document: null }, {}, { document: sample(), extra: 1 }]) {
      expect(parseOwnerArgs("tonic.draft_profile", args).ok, JSON.stringify(Object.keys(args))).toBe(false);
    }
    expect(parseOwnerArgs("tonic.show_draft", { version: V1 }).ok).toBe(false);
    expect(parseOwnerArgs("tonic.profile_versions", { all: true }).ok).toBe(false);
  });

  it("a draft's arguments may be 260 KiB: the parser's 256 KiB and room for the wrapper", () => {
    expect(MAX_DRAFT_ARGS_BYTES).toBe(260 * 1024);
  });
});

describe("the draft check", () => {
  it("given a document the parser and the net accept, then it gives the document and its canonical bytes", () => {
    const r = checkDraft(JSON.stringify(sample()), [], "allow");
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.canonical).toEqual(canonicalBytes(doc()));
  });

  it("security: given a document marked synthetic, then it is refused unless the run is local, so a test fixture never reaches staging or production", () => {
    const fixture = { ...sample(), synthetic: true };
    expect(checkDraft(JSON.stringify(fixture), [], "refuse")).toEqual({ ok: false, findings: [{ path: "synthetic", rule: "synthetic-document" }] });
    expect(checkDraft(JSON.stringify(fixture), [], "allow").ok).toBe(true);
  });

  it("security: given a contact detail, then the parser's rule and path are the finding, never the value", () => {
    const email = ["robin", "@", "example", ".org"].join("");
    const r = checkDraft(JSON.stringify(withValue(["person", "summary", "text"], `Write to ${email} any time.`)), [], "allow");
    expect(r).toEqual({ ok: false, findings: [{ path: "person.summary.text", rule: "contact_detail" }] });
    expect(JSON.stringify(r)).not.toContain(email);
  });

  it("security: given token shapes in two places, then every net finding is listed by rule and path, never the value", () => {
    const token = ["gh", "p_", "aB3dE6gH9k".repeat(4)].join("");
    const aws = ["AK", "IA", "ABCDEFGHIJ234567"].join("");
    const d = withValue(["person", "region"], `near ${token}`, withValue(["roles", 0, "title"], `Engineer ${aws}`));
    const r = checkDraft(JSON.stringify(d), [], "allow");
    if (r.ok) throw new Error("accepted");
    expect(r.findings).toContainEqual({ path: "person.region", rule: "github-token" });
    expect(r.findings).toContainEqual({ path: "roles[0].title", rule: "aws-access-key" });
    expect(JSON.stringify(r)).not.toContain(token);
    expect(JSON.stringify(r)).not.toContain(aws);
  });

  it("security: given Tonic's own signing key material anywhere, links included, then it is refused as run-credential", () => {
    const secret = ["Zx9", "Qw8", "Er7", "Ty6", "Ui5", "Op4"].join("-");
    const r = checkDraft(JSON.stringify(withValue(["person", "summary", "text"], `Notes ${secret} end`)), [secret], "allow");
    expect(r).toEqual({ ok: false, findings: [{ path: "person.summary.text", rule: "run-credential" }] });
  });
});

describe("the draft answers", () => {
  it("with nothing published, every item is added and nothing is replaced", () => {
    const b = bodyOf(draftAnswer(V1, doc(), { version: null, document: null, unavailable: false }));
    expect(b["stored"]).toBe(true);
    expect(b["version"]).toBe(V1);
    expect(b["replaces"]).toBeNull();
    expect((b["diff"] as { change: string }[]).every((l) => l.change === "added")).toBe(true);
    expect(b).not.toHaveProperty("current_unavailable");
  });

  it("with a current version, the diff is against it and replaces names it", () => {
    const after = withValue(["roles", 0, "highlights", 0, "text"], "Moved the nightly batch job to a durable event queue");
    const b = bodyOf(draftAnswer(V2, doc(after), { version: V1, document: doc(), unavailable: false }));
    expect(b["replaces"]).toBe(V1);
    expect(b["diff"]).toEqual([expect.objectContaining({ section: "roles", change: "changed" })]);
  });

  it("with a current version Tonic can't serve, the diff is against nothing and the answer says the current version is unavailable", () => {
    const b = bodyOf(draftAnswer(V1, doc(), { version: null, document: null, unavailable: true }));
    expect(b["current_unavailable"]).toBe(true);
    expect(b["replaces"]).toBeNull();
  });

  it("a refusal stores nothing and lists the findings", () => {
    expect(bodyOf(refusedDraftAnswer([{ path: "person.region", rule: "github-token" }]))).toEqual({ stored: false, findings: [{ path: "person.region", rule: "github-token" }] });
  });

  it("show_draft with no draft says so; with one, it gives the document, its version and the diff", () => {
    expect(bodyOf(showDraftAnswer(null, { version: null, document: null, unavailable: false }))).toEqual({ draft: null });
    const b = bodyOf(showDraftAnswer({ version: V2, document: doc() }, { version: V1, document: doc(), unavailable: false }));
    expect(b).toMatchObject({ version: V2, replaces: V1, diff: [] });
    expect(b["draft"]).toEqual(JSON.parse(new TextDecoder().decode(canonicalBytes(doc()))));
  });
});

describe("the stored versions", () => {
  const T0 = "2026-12-01T00:00:00.000Z";
  const T1 = "2026-12-05T00:00:00.000Z";
  const T2 = "2026-12-09T00:00:00.000Z";

  it("are listed newest first, the current one marked, each with its key id, whether that key is Tonic's, and unsigned times", () => {
    const b = bodyOf(
      versionsAnswer({
        stored: [
          { version: V1, kid: "tonic-profile-00000001" },
          { version: V2, kid: "tonic-profile-0000000a" },
          { version: V3, kid: null },
        ],
        current: V2,
        knownKid: (k) => k === "tonic-profile-0000000a",
        history: [
          { version: V1, from: T0, until: T1 },
          { version: V2, from: T1, until: null },
          { version: V3, from: T2, until: T2 },
        ],
      }),
    );
    expect(b).toEqual({
      times: "unsigned",
      versions: [
        { version: V3, current: false, kid: null, key: "unreadable", from: T2, until: T2 },
        { version: V2, current: true, kid: "tonic-profile-0000000a", key: "current", from: T1, until: null },
        { version: V1, current: false, kid: "tonic-profile-00000001", key: "retired", from: T0, until: T1 },
      ],
    });
  });

  it("a version the history doesn't know comes last, with no times", () => {
    const b = bodyOf(versionsAnswer({ stored: [{ version: V2, kid: "k" }, { version: V1, kid: "k" }], current: null, knownKid: () => true, history: [{ version: V1, from: T0, until: T1 }] }));
    expect((b["versions"] as { version: string; from: string | null }[]).map((v) => [v.version, v.from])).toEqual([
      [V1, T0],
      [V2, null],
    ]);
  });
});

describe("the publishing Tools (PR 3)", () => {
  it("are listed after the draft Tools, each requiring tonic:write; withdraw is the one destructive Tool", () => {
    const m = tonicManifest(CONTRACT_VERSION);
    expect(OWNER_TOOLS).toEqual(["tonic.draft_profile", "tonic.show_draft", "tonic.profile_versions", "tonic.publish_profile", "tonic.rollback_profile", "tonic.withdraw_version"]);
    const version = { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" };
    const replaces = { anyOf: [version, { type: "null" }] };
    for (const name of ["tonic.publish_profile", "tonic.rollback_profile"]) {
      const t = m.tools.find((x) => x.name === name);
      expect(t?.input_schema).toEqual({ type: "object", properties: { version, replaces }, required: ["version", "replaces"], additionalProperties: false });
      expect(t?.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
    const w = m.tools.find((x) => x.name === "tonic.withdraw_version");
    expect(w?.input_schema).toEqual({ type: "object", properties: { version }, required: ["version"], additionalProperties: false });
    expect(w?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
  });

  it("take a version and the version they expect to replace (null: nothing published); withdraw takes a version alone", () => {
    expect(parseOwnerArgs("tonic.publish_profile", { version: V1, replaces: null })).toEqual({ ok: true, value: { tool: "tonic.publish_profile", version: V1, replaces: null } });
    expect(parseOwnerArgs("tonic.rollback_profile", { version: V1, replaces: V2 })).toEqual({ ok: true, value: { tool: "tonic.rollback_profile", version: V1, replaces: V2 } });
    expect(parseOwnerArgs("tonic.withdraw_version", { version: V1 })).toEqual({ ok: true, value: { tool: "tonic.withdraw_version", version: V1 } });
    for (const [tool, args] of [
      ["tonic.publish_profile", { version: V1 }],
      ["tonic.publish_profile", { version: "short", replaces: null }],
      ["tonic.publish_profile", { version: V1, replaces: "short" }],
      ["tonic.rollback_profile", { version: V1, replaces: null, extra: 1 }],
      ["tonic.withdraw_version", { version: V1, replaces: null }],
      ["tonic.withdraw_version", {}],
    ] as const) {
      expect(parseOwnerArgs(tool, args).ok, `${tool} ${JSON.stringify(args)}`).toBe(false);
    }
  });

  it("answer what was done, or the refusal with its detail; nothing else", () => {
    expect(bodyOf(writeAnswer({ action: "published", version: V2, replaces: V1, pruned: [V3] }))).toEqual({ done: true, action: "published", version: V2, replaces: V1, pruned: [V3] });
    expect(bodyOf(refusedWriteAnswer("current-moved", `${V2} is current, not ${V1}`))).toEqual({ done: false, refusal: "current-moved", detail: `${V2} is current, not ${V1}` });
  });
});
