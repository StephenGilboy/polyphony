// FER-0001 / D-241 in the Workers runtime: Fermata's SubjectId engine,
// `importSubjectPepper` and `deriveSubjectId`, against D-207's vectors
// (crates/subject-id/vectors/subject-id.json, read as they are). For each
// accepted vector the SubjectId and the normalised address must match; for
// each refused one the refusal kind, read from its `refusal` text: `pepper:`
// means importSubjectPepper refuses; `invalid email: <reason>` means
// deriveSubjectId answers Counterpoint's InvalidEmail with exactly that
// reason. Any other prefix fails.
import { deriveSubjectId, importSubjectPepper } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import vectors from "../../../../crates/subject-id/vectors/subject-id.json";
import { errorOf, value } from "./helpers";

type Accepted = { name: string; pepper: string; email: string; normalised: string; subject_id: string };
type Refused = { name: string; pepper: string; email: string; refusal: string };
const accepted = vectors.accepted as Accepted[];
const refused = vectors.refused as Refused[];

describe("D-207's vectors through Fermata's Web Crypto engine", () => {
  it("has vectors of both kinds", () => {
    expect(accepted.length).toBeGreaterThan(0);
    expect(refused.length).toBeGreaterThan(0);
  });

  it.each(accepted.map((v) => [v.name, v] as const))("accepted: %s", async (_name, v) => {
    const key = value(await importSubjectPepper(v.pepper));
    expect(value(await deriveSubjectId(v.email, key))).toEqual({ normalised: v.normalised, subjectId: v.subject_id });
    // The same every time.
    expect(value(await deriveSubjectId(v.email, key))).toEqual({ normalised: v.normalised, subjectId: v.subject_id });
  });

  it.each(refused.map((v) => [v.name, v] as const))("refused: %s", async (_name, v) => {
    if (v.refusal.startsWith("pepper: ")) {
      expect(errorOf(await importSubjectPepper(v.pepper))).toEqual({ type: "InvalidSubjectPepper" });
    } else if (v.refusal.startsWith("invalid email: ")) {
      const key = value(await importSubjectPepper(v.pepper));
      expect(errorOf(await deriveSubjectId(v.email, key))).toEqual({ type: "InvalidEmail", detail: v.refusal.slice("invalid email: ".length) });
    } else {
      throw new Error(`unknown refusal kind: ${v.refusal}`);
    }
  });
});

describe("security: the Subject pepper", () => {
  const PEPPER = accepted[0]?.pepper ?? "";

  it("given the pepper, when imported, then the key is non-extractable and exportKey fails", async () => {
    const key = value(await importSubjectPepper(PEPPER));
    expect(key.extractable).toBe(false);
    expect(key.usages).toEqual(["sign"]);
    expect(key.algorithm).toMatchObject({ name: "HMAC", hash: { name: "SHA-256" } });
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    await expect(crypto.subtle.exportKey("jwk", key)).rejects.toThrow();
  });

  it("refuses every spelling but its one, and anything that is not a string", async () => {
    for (const bad of [`${PEPPER}=`, ` ${PEPPER}`, `${PEPPER}\n`, PEPPER.replace(/_/g, "/"), PEPPER.slice(0, 42), `${PEPPER}A`, "", "\ud800".repeat(43)]) {
      expect(errorOf(await importSubjectPepper(bad))).toEqual({ type: "InvalidSubjectPepper" });
    }
    expect(errorOf(await importSubjectPepper(undefined as unknown as string))).toEqual({ type: "InvalidSubjectPepper" });
  });

  it("the refusal never holds the pepper", async () => {
    const r = await importSubjectPepper(`${PEPPER}=`);
    expect(JSON.stringify(r)).not.toContain(PEPPER);
  });

  it("deriveSubjectId refuses a key that is not an HMAC key it can sign with", async () => {
    const other = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    expect(errorOf(await deriveSubjectId("a@example.test", other)).type).toBe("Internal");
    expect(errorOf(await deriveSubjectId("a@example.test", {} as CryptoKey))).toEqual({ type: "MalformedInput" });
  });

  it("given two environments' peppers, when the same email is derived in each, then the SubjectIds differ (D-46)", async () => {
    const a = value(await importSubjectPepper(accepted[0]?.pepper ?? ""));
    const b = value(await importSubjectPepper(accepted[4]?.pepper ?? ""));
    const x = value(await deriveSubjectId("owner@example.test", a));
    const y = value(await deriveSubjectId("owner@example.test", b));
    expect(x.normalised).toBe(y.normalised);
    expect(x.subjectId).not.toBe(y.subjectId);
  });

  it("look-alikes of the Owner's address never derive the Owner's SubjectId", async () => {
    const key = value(await importSubjectPepper(PEPPER));
    const owner = value(await deriveSubjectId("owner@example.test", key)).subjectId;
    for (const look of ["owner+tag@example.test", "0wner@example.test", "owner@example.tes", "Kowner@example.test", "оwner@example.test"]) {
      const r = await deriveSubjectId(look, key);
      if (r.ok) expect(r.value.subjectId).not.toBe(owner);
    }
  });
});
