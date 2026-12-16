// FER-0010 PR 4 (FU-451, D-245's residual): a Sign-in link the retention
// run deleted is gone for good. Its hash, presented again, consumes
// nothing, and the run never re-inserts a row it deleted.
import { describe, expect, it } from "vitest";
import { fermataLog } from "../../src/shell/oauth/log.ts";
import { retentionRun } from "../../src/shell/retention/run.ts";
import { consumeSignInLink } from "../../src/shell/storage/index.ts";
import { captured } from "../helpers.ts";
import { d1Now, db, email, freshStorePerTest, rows, subjectId, tokenHash } from "../storage/fixtures.ts";

freshStorePerTest();

const DAY = 24 * 60 * 60;
const emptyLibrary = { listUserGrants: async () => ({ items: [] }) } as unknown as Parameters<typeof retentionRun>[2];

describe("security (FU-451): given a used Sign-in link the run deleted", () => {
  it("then its hash, presented again, consumes nothing, and no row with that hash comes back", async () => {
    const now = await d1Now();
    await db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at, used_at) VALUES (?1, ?2, ?3, ?4)").bind(tokenHash(1), email("gone"), now - 2 * DAY, now - 2 * DAY + 60).run();
    await captured(() => retentionRun({ log: fermataLog("staging"), ownerSubjectId: `${subjectId("Owner").slice(0, 42)}A` }, db, emptyLibrary, now));
    expect(await rows("sign_in_links")).toEqual([]);
    expect(await consumeSignInLink(db, tokenHash(1), now)).toEqual({ ok: true, value: null });
    expect(await rows("sign_in_links")).toEqual([]);
  });
});
