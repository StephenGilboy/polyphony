// D-375's link rule is written twice, because the browser's script can't
// import the Worker's code: both run over one table (OVT-0010).
import { describe, expect, it } from "vitest";
import { linkAllowed as inBrowser } from "../../public/connect/assets/chat.js";
import { linkAllowed as inWorker } from "../../src/domain/chat/places.ts";
import { LINK_TABLE, TABLE_PLACES } from "../fixtures/links.ts";

describe("security: given a link in the chat or on a page", () => {
  it.each(LINK_TABLE)("then %s is live in both, or in neither: %s", (raw, live) => {
    const u = new URL(raw);
    expect(inWorker(u, TABLE_PLACES)).toBe(live);
    expect(inBrowser(u, TABLE_PLACES)).toBe(live);
  });
});
