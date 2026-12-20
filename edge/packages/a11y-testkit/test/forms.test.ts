// ACC-0002, the pure parts of the form audit (D-123) and the ARIA snapshot
// comparison, and the suite's refusal of malformed form and chat cases.
import { describe, expect, it } from "vitest";
import { turnsAutofillOff, validAutocomplete } from "../src/autocomplete.ts";
import { compareSnapshot, mayWrite } from "../src/snapshot.ts";
import { checkSuiteOptions } from "../src/browser/site.ts";
import { cleanSite } from "../fixtures/site.ts";

describe("the autocomplete grammar (1.3.5)", () => {
  it.each(["email", "one-time-code", "name", "section-a shipping postal-code", "billing work email", "home tel", "username webauthn", "on", "ON", "current-password"])(
    "given %s, then it is a valid token list",
    (value) => expect(validAutocomplete(value)).toBe(true),
  );

  it.each(["e-mail", "", "work name", "email shipping", "section- email", "tel tel", "otp"])("given %s, then it is refused", (value) => {
    expect(validAutocomplete(value)).toBe(false);
  });

  it("given the keyword that turns autofill off, in any case, then it is recognised", () => {
    expect(turnsAutofillOff("OFF")).toBe(true);
    expect(turnsAutofillOff("one-time-code")).toBe(false);
  });
});

describe("ARIA snapshots compare exactly", () => {
  const committed = '- heading "Step 12 of 20" [level=1]\n- button "Send"\n';

  it("given the same tree, then it matches", () => {
    expect(compareSnapshot(committed, committed, "default")).toEqual({ kind: "same" });
  });

  it("given a two-digit number that changed, then it fails as changed with the lines that differ", () => {
    const outcome = compareSnapshot('- heading "Step 13 of 20" [level=1]\n- button "Send"\n', committed, "default");
    expect(outcome).toEqual({ kind: "changed", diff: '- - heading "Step 12 of 20" [level=1]\n+ - heading "Step 13 of 20" [level=1]' });
  });

  it("given a committed file checked out with CRLF line endings, then it still matches, and a real change still fails", () => {
    expect(compareSnapshot(committed, committed.replaceAll("\n", "\r\n"), "default")).toEqual({ kind: "same" });
    expect(compareSnapshot(committed.replace("Send", "Go"), committed.replaceAll("\n", "\r\n"), "default").kind).toBe("changed");
  });

  it("given an added element, then it fails as changed", () => {
    expect(compareSnapshot(`${committed}- link "More"\n`, committed, "none").kind).toBe("changed");
  });

  it("given no committed file and no update flag, then it fails as missing and nothing may be written", () => {
    expect(compareSnapshot(committed, null, "default")).toEqual({ kind: "missing" });
    expect(mayWrite("default", false, false)).toBe(false);
    expect(mayWrite("none", false, false)).toBe(false);
  });

  it("given --update-snapshots, then a missing or changed file is written, and missing writes only missing files", () => {
    expect(compareSnapshot(committed, null, "changed")).toEqual({ kind: "written" });
    expect(compareSnapshot("- other\n", committed, "all")).toEqual({ kind: "written" });
    expect(compareSnapshot("- other\n", committed, "missing").kind).toBe("changed");
    expect(compareSnapshot(committed, null, "missing")).toEqual({ kind: "written" });
  });
});

describe("form and chat cases", () => {
  const form = cleanSite.forms[0];
  const chat = cleanSite.chats[0];

  it("given the clean site, then its form and chat cases are accepted", () => {
    expect(form).toBeDefined();
    expect(chat).toBeDefined();
    expect(() => checkSuiteOptions(cleanSite)).not.toThrow();
  });

  it("given a form on a path the registry doesn't list, then the suite refuses it", () => {
    if (!form) throw new Error("no form case");
    expect(() => checkSuiteOptions({ ...cleanSite, forms: [{ ...form, path: "/nowhere" }] })).toThrow(/form .*\/nowhere.*not in the registry/);
  });

  it("given a form case whose action isn't a path, or two form cases posting to one path, then the suite refuses it", () => {
    const f0 = cleanSite.forms[0] as (typeof cleanSite.forms)[number];
    expect(() => checkSuiteOptions({ ...cleanSite, forms: [{ ...f0, action: "https://elsewhere.example/post" }] })).toThrow(/action .* not a path/);
    expect(() => checkSuiteOptions({ ...cleanSite, forms: [f0, { ...f0, form: "form + form", action: f0.path }] })).toThrow(/two form cases post to/);
    expect(() => checkSuiteOptions({ ...cleanSite, forms: [f0, { ...f0, form: "form + form", action: "/elsewhere" }] })).not.toThrow();
  });

  it("given a form case with no invalid values, then the suite refuses it", () => {
    if (!form) throw new Error("no form case");
    expect(() => checkSuiteOptions({ ...cleanSite, forms: [{ ...form, invalid: {} }] })).toThrow(/no invalid values/);
  });

  it("given a form or chat case with a key the testkit doesn't know, then the suite refuses it", () => {
    if (!form || !chat) throw new Error("no cases");
    expect(() => checkSuiteOptions({ ...cleanSite, forms: [{ ...form, skip: true } as typeof form] })).toThrow(/unknown key skip/);
    expect(() => checkSuiteOptions({ ...cleanSite, chats: [{ ...chat, quiet: true } as typeof chat] })).toThrow(/unknown key quiet/);
  });

  it("given a site without forms or chats, then the suite refuses it, so a Worker can't forget them", () => {
    const { forms: _f, ...noForms } = cleanSite;
    expect(() => checkSuiteOptions(noForms)).toThrow(/missing forms/);
  });
});
