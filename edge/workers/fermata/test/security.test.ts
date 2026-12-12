// FER-0001 security scenarios (D-35), in the Workers runtime.
import { describe, expect, it } from "vitest";
import { startup } from "../src/shell/startup.ts";
import { LIFETIMES, identityOf } from "./fixtures/config.ts";
import { captured, envWith, fetchWith } from "./helpers.ts";

const id = identityOf("staging");
const PEPPER_SPELLINGS = [`${id.pepper}=`, ` ${id.pepper}`, `${id.pepper}\n`, id.pepper.replace(/_/g, "/"), id.pepper.slice(0, 42), `${id.pepper}A`, id.pepper.slice(0, 42) + "9"];

describe("security: fail closed", () => {
  it.each([["SUBJECT_PEPPER"], ["OWNER_EMAIL"], ["OWNER_SUBJECT_ID"], ["FERMATA_LIFETIMES"], ["POLYPHONY_ENVIRONMENT"], ["FERMATA_ISSUER"], ["FERMATA_RESOURCE"]])(
    "given %s missing, when Fermata starts, then it serves nothing (503) rather than falling back to a default",
    async (name) => {
      const env = envWith({ [name]: undefined });
      for (const path of ["/oauth/authorize", "/.well-known/openid-configuration", "/"]) {
        const r = await fetchWith(env, path);
        expect(r.status).toBe(503);
        expect(await r.text()).toBe('{"error":"unavailable"}');
      }
      const s = await startup(env);
      expect(s).toEqual({ ok: false, settings: [name] });
    },
  );

  it("given a pepper in any spelling but its one, when Fermata starts, then it refuses and names SUBJECT_PEPPER only", async () => {
    for (const p of PEPPER_SPELLINGS) {
      expect(await startup(envWith({ SUBJECT_PEPPER: p }))).toEqual({ ok: false, settings: ["SUBJECT_PEPPER"] });
    }
  });

  it("given an Owner SubjectId of chat, empty or malformed, when Fermata starts, then it refuses; it never runs with no Owner", async () => {
    for (const o of ["chat", "", "x", `${id.ownerSubjectId}=`]) {
      expect(await startup(envWith({ OWNER_SUBJECT_ID: o }))).toEqual({ ok: false, settings: ["OWNER_SUBJECT_ID"] });
    }
  });

  it("given lifetimes with an extra member or a value as a string or a float, then Fermata refuses to serve", async () => {
    for (const bad of [
      { ...LIFETIMES, grant_chat: 1 },
      { ...LIFETIMES, access_token: "1800" },
      { ...LIFETIMES, grant_owner: 432000.5 },
    ]) {
      const s = await startup(envWith({ FERMATA_LIFETIMES: JSON.stringify(bad) }));
      expect(s.ok).toBe(false);
    }
    expect((await fetchWith(envWith({ FERMATA_LIFETIMES: "not json" }))).status).toBe(503);
  });
});

describe("security: identity confusion", () => {
  it("given an address that only looks like the Owner's, when its Subject is derived, then it is never the Owner's and is a Visitor, or is refused", async () => {
    const s = await startup(envWith());
    if (!s.ok) throw new Error("startup refused");
    for (const look of ["owner+tag@example.test", "0wner@example.test", "owner@example.tes", "Kowner@example.test", "оwner@example.test", "owner@example.test​"]) {
      const r = await s.fermata.subjectFor(look);
      if (r.ok) {
        expect(r.value.subjectId).not.toBe(id.ownerSubjectId);
        expect(r.value.kind).toBe("Visitor");
      } else {
        expect(r.error.type).toBe("InvalidEmail");
      }
    }
    // Case and spaces fold to the Owner's own address (D-197).
    const same = await s.fermata.subjectFor("  OWNER@Example.Test ");
    expect(same.ok && same.value.kind).toBe("Owner");
  });
});

describe("security: no secret or personal data in logs or answers", () => {
  it("given any request, when Fermata logs or answers, then no email address, pepper or SubjectId input appears", async () => {
    const cases: Record<string, unknown>[] = [
      {},
      { SUBJECT_PEPPER: `${id.pepper}=` },
      { OWNER_SUBJECT_ID: identityOf("production").ownerSubjectId },
      { OWNER_EMAIL: "leaky-marker@example.test" },
      { OWNER_EMAIL: "Kleaky@example.test" },
      { FERMATA_LIFETIMES: '{"leaky-marker":1}' },
      { OWNER_SUBJECT_ID: "leaky-marker" },
    ];
    for (const over of cases) {
      const { result, lines } = await captured(async () => {
        const r = await fetchWith(envWith(over), "/oauth/authorize?email=owner%40example.test", { headers: { cookie: "x=owner@example.test" } });
        return { status: r.status, body: await r.text() };
      });
      const all = [result.body, ...lines].join("\n");
      for (const banned of [id.pepper, id.ownerEmail, "example.test", "leaky", identityOf("production").ownerSubjectId, "@"]) {
        expect(all, JSON.stringify(over)).not.toContain(banned);
      }
    }
  });

  it("names the refused setting in one log line, and only once per isolate's env", async () => {
    const env = envWith({ SUBJECT_PEPPER: undefined });
    const { lines } = await captured(async () => {
      await fetchWith(env);
      await fetchWith(env);
    });
    expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual([{ request_id: null, worker: "fermata", environment: env["POLYPHONY_ENVIRONMENT"], outcome: "startup_refused", reason: "SUBJECT_PEPPER" }]);
  });
});
