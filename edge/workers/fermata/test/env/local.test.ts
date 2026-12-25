// Run by the "local" project: Fermata as wrangler.jsonc's top level
// configures it, with local's own synthetic pepper.
import { describe, expect, it } from "vitest";
import { startup } from "../../src/shell/startup.ts";
import { identityOf } from "../fixtures/config.ts";
import { envWith } from "../helpers.ts";
import { fermataFor } from "../oauth/harness.ts";

describe("given Fermata running locally", () => {
  it("starts with local's pepper and Owner, and the same email derives another SubjectId than staging's (D-46)", async () => {
    const s = await startup(envWith());
    if (!s.ok) throw new Error(`startup refused: ${s.settings.join(",")}`);
    const r = await s.fermata.subjectFor(identityOf("staging").ownerEmail);
    expect(r.ok && r.value.subjectId).not.toBe(identityOf("staging").ownerSubjectId);
    expect(s.fermata.environment).toBe("local");
  });
});

describe("given local, which has no Access in front (FER-0014)", () => {
  it("when a request arrives with no assertion, then Fermata answers it and fetches no certs", async () => {
    let fetched = 0;
    const f = fermataFor({ env: "local", fetchCerts: async () => ((fetched += 1), "") });
    const r = await f.send(new Request(`${f.origin}/.well-known/oauth-authorization-server/oauth`));
    expect(r.status).toBe(200);
    expect(fetched).toBe(0);
  });
});
