// Run by the "production" project: Fermata as env.production configures it,
// with production's own synthetic pepper. Held from every deploy until its
// config handover (FU-440), not by a refusal here.
import { describe, expect, it } from "vitest";
import { startup } from "../../src/shell/startup.ts";
import { identityOf } from "../fixtures/config.ts";
import { envWith } from "../helpers.ts";

describe("security: given two environments", () => {
  it("when the same email is derived in each, then the SubjectIds differ because each has its own pepper (D-46)", async () => {
    const s = await startup(envWith());
    if (!s.ok) throw new Error(`startup refused: ${s.settings.join(",")}`);
    expect(s.fermata.environment).toBe("production");
    const email = identityOf("staging").ownerEmail;
    expect(identityOf("production").ownerEmail).toBe(email);
    const r = await s.fermata.subjectFor(email);
    expect(r.ok && r.value.subjectId).toBe(identityOf("production").ownerSubjectId);
    expect(r.ok && r.value.subjectId).not.toBe(identityOf("staging").ownerSubjectId);
  });

  it("refuses production started with staging's Owner SubjectId", async () => {
    expect(await startup(envWith({ OWNER_SUBJECT_ID: identityOf("staging").ownerSubjectId }))).toEqual({ ok: false, settings: ["OWNER_SUBJECT_ID"] });
  });
});
