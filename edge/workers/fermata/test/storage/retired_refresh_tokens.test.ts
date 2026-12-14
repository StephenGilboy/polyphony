// FU-725 (D-357): retired refresh token hashes, per Grant.
import { describe, expect, it } from "vitest";
import type { D1Database } from "../../src/shell/storage/d1.ts";
import { refreshTokenRetired, retireRefreshToken } from "../../src/shell/storage/index.ts";
import { db, freshStorePerTest, rows, tokenHash } from "./fixtures.ts";

freshStorePerTest();

const GRANT = "fixture-grant";
const down = { prepare: () => { throw new Error("d1 down"); }, batch: () => Promise.reject(new Error("d1 down")) } as unknown as D1Database;

describe("retired refresh tokens", () => {
  it("given a retired hash, then it is known for its Grant only, and retiring it again changes nothing", async () => {
    expect(await refreshTokenRetired(db, GRANT, tokenHash(1))).toEqual({ ok: true, value: false });
    expect(await retireRefreshToken(db, GRANT, tokenHash(1))).toEqual({ ok: true, value: true });
    expect(await retireRefreshToken(db, GRANT, tokenHash(1))).toEqual({ ok: true, value: true });
    expect(await refreshTokenRetired(db, GRANT, tokenHash(1))).toEqual({ ok: true, value: true });
    expect(await refreshTokenRetired(db, "another-grant", tokenHash(1))).toEqual({ ok: true, value: false });
    expect(await rows("retired_refresh_tokens")).toHaveLength(1);
  });

  it("security: given anything but a 64-character lower-case hex hash, or no Grant id, then storage refuses it before D1", async () => {
    for (const bad of ["", "A".repeat(64), "a".repeat(63), `${"a".repeat(63)}'`]) {
      expect(await retireRefreshToken(db, GRANT, bad)).toEqual({ ok: false, error: { code: "invalid" } });
      expect(await refreshTokenRetired(db, GRANT, bad)).toEqual({ ok: false, error: { code: "invalid" } });
    }
    expect(await retireRefreshToken(db, "", tokenHash(2))).toEqual({ ok: false, error: { code: "invalid" } });
    expect(await rows("retired_refresh_tokens")).toEqual([]);
  });

  it("given D1 failing, then both answer storage_failed", async () => {
    expect(await retireRefreshToken(down, GRANT, tokenHash(3))).toEqual({ ok: false, error: { code: "storage_failed" } });
    expect(await refreshTokenRetired(down, GRANT, tokenHash(3))).toEqual({ ok: false, error: { code: "storage_failed" } });
  });
});
