// CAD-0014 PR 3: Cadence turns away a cookie of the wrong shape before it
// asks Fermata, so its copy of the shape and Fermata's own rule must agree.
// A change to one alone fails here, instead of signing the Owner out. The same
// for a Confirmation's reference (PR 4).
import { describe, expect, it } from "vitest";
import { OWNER_COOKIE, isOwnerCookieAlone, ownerSessionCookie } from "../../../fermata/src/domain/grants_view/owner_session.ts";
import { isReference } from "../../../fermata/src/domain/grants_view/owner_confirmation.ts";
import { isConfirmationReference, isOwnerCookie } from "../../src/domain/owner_page.ts";

const ID = `${"a-Z_9".repeat(8)}xyA`;
const GOOD = `${OWNER_COOKIE}=${ID}`;
const ENDS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"].map((c) => `${OWNER_COOKIE}=${ID.slice(0, -1)}${c}`);

const COOKIES: readonly unknown[] = [
  GOOD, ...ENDS,
  "", " ", ID, OWNER_COOKIE, `${OWNER_COOKIE}=`, `${OWNER_COOKIE}=${ID.slice(1)}`, `${GOOD}A`,
  ` ${GOOD}`, `${GOOD} `, `${GOOD}\n`, `\n${GOOD}`, `${GOOD}\r\nx: y`, `x\n${GOOD}`, `${GOOD};`, `; ${GOOD}`, `${GOOD}, ${GOOD}`,
  `${GOOD}; ${GOOD}`, `${GOOD};${GOOD}`, `${GOOD}; __Host-fermata-grants=${ID}`, `__Host-fermata-grants=${ID}; ${GOOD}`, `__Host-fermata-grants=${ID}`,
  GOOD.toLowerCase(), GOOD.toUpperCase(), `x${GOOD}`, `${OWNER_COOKIE} =${ID}`, `${OWNER_COOKIE}="${ID}"`, `${OWNER_COOKIE}==${ID}`,
  `${OWNER_COOKIE}=${ID.slice(1)}é`, `${OWNER_COOKIE}=${ID.slice(1)}\ud800`, `${OWNER_COOKIE}=${ID.slice(2)}+/`, GOOD.repeat(1_000),
  ownerSessionCookie(ID), undefined, null, 7, {}, [GOOD], { toString: () => GOOD },
];

describe("security: the Owner session's cookie has one shape, here and in Fermata", () => {
  it("given each cookie, then Cadence and Fermata say the same of it", () => {
    const disagree = COOKIES.filter((c) => isOwnerCookie(c) !== isOwnerCookieAlone(c));
    expect(disagree).toEqual([]);
  });

  it("given the cookie Fermata sets, then both take it, and no other of the list but its like", () => {
    expect(isOwnerCookie(ownerSessionCookie(ID).split(";")[0])).toBe(true);
    const taken = COOKIES.filter(isOwnerCookie);
    expect(taken).toHaveLength(1 + 16);
    expect(taken.every((c) => ENDS.includes(c))).toBe(true);
  });
});

describe("security: a Confirmation's reference has one shape, here and in Fermata", () => {
  const REFERENCES: readonly unknown[] = [ID, "-".repeat(43), "_".repeat(43), "", ID.slice(1), `${ID}A`, `${ID}\n`, ` ${ID.slice(1)}`, `${ID.slice(1)}=`, `${ID.slice(1)}+`, `${ID.slice(1)}é`, `${ID}&c=${ID}`, undefined, null, 7, [ID], { toString: () => ID }];

  it("given each reference, then Cadence and Fermata say the same of it, and take the well-formed ones alone", () => {
    expect(REFERENCES.filter((r) => isConfirmationReference(r) !== isReference(r))).toEqual([]);
    expect(REFERENCES.filter(isConfirmationReference)).toEqual(REFERENCES.slice(0, 3));
  });
});
