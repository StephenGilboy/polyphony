// One table for both link matchers (OVT-0010, D-375): chat.js's, in the
// browser, and chat/places.ts's, in the Worker. test/node/places.test.ts runs
// each over it, so they can't drift apart.
import type { LinkPlace } from "../../src/domain/chat/places.ts";

export const TABLE_PLACES: readonly LinkPlace[] = [
  { origin: "https://owner.example", prefix: null },
  { origin: "https://code.example", prefix: "/someone" },
  { origin: "https://docs.example", prefix: "/guide/" },
  { origin: "https://root.example", prefix: "/", exact: true },
  { origin: "https://empty.example", prefix: "" },
];

/** A URL, and whether it is one of the places. */
export const LINK_TABLE: readonly (readonly [string, boolean])[] = [
  ["https://owner.example/", true],
  ["https://owner.example/any/path?q=1#top", true],
  ["https://owner.example:8443/", false],
  ["http://owner.example/", false],
  ["https://user@owner.example/", false],
  ["https://user:pw@owner.example/", false],
  ["https://owner.example@evil.example/", false],
  ["https://owner.example.evil.example/", false],
  ["https://sub.owner.example/", false],
  ["https://оwner.example/", false], // a Cyrillic о
  ["https://code.example/someone", true],
  ["https://code.example/someone/project?tab=1", true],
  ["https://code.example/someone-else", false],
  ["https://code.example/someone%2f..%2fother", false],
  ["https://code.example/someone/../other", false],
  ["https://code.example/", false],
  ["https://docs.example/guide/start", true],
  ["https://docs.example/guide", false],
  ["https://root.example", true],
  ["https://root.example/?q=1", true],
  ["https://root.example/page", false],
  ["https://empty.example/", false],
  ["javascript:alert(1)//https://owner.example/", false],
  ["data:text/html,https://owner.example/", false],
];
