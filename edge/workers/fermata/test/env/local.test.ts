// Run by the "local" project: Fermata as wrangler.jsonc's top level
// configures it, with local's own synthetic pepper.
import { describe, expect, it } from "vitest";
import { startup } from "../../src/shell/startup.ts";
import { identityOf } from "../fixtures/config.ts";
import { envWith } from "../helpers.ts";

describe("given Fermata running locally", () => {
  it("starts with local's pepper and Owner, and the same email derives another SubjectId than staging's (D-46)", async () => {
    const s = await startup(envWith());
    if (!s.ok) throw new Error(`startup refused: ${s.settings.join(",")}`);
    const r = await s.fermata.subjectFor(identityOf("staging").ownerEmail);
    expect(r.ok && r.value.subjectId).not.toBe(identityOf("staging").ownerSubjectId);
    expect(s.fermata.environment).toBe("local");
  });
});
