// Acceptance: "No axe or html-validate rule is disabled anywhere, and a test
// fails if the testkit's configuration disables one."
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { disablingForms } from "../src/guard.ts";
import { checkSuiteOptions } from "../src/browser/site.ts";
import { cleanSite } from "../fixtures/site.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const SELF = "test/guard.test.ts";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules") return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("the no-rule-off guard", () => {
  it.each([
    ["axe disableRules", "new AxeBuilder({ page }).disableRules(['color-contrast'])"],
    ["an axe rules option", "builder.options({ rules: { 'color-contrast': { enabled: false } } })"],
    ["an enabled: false switch", "{ enabled: false }"],
    ["an html-validate rule set to off", '{ "extends": [], "rules": { "input-missing-label": "off" } }'],
    ["an html-validate rule set to 0", "rules: { 'no-dup-id': 0 }"],
    ["an axe-ignore comment", "/* axe-ignore color-contrast */"],
    ["an html-validate disable directive", "<!-- [html-validate-disable-next no-dup-id] -->"],
    ["an axe locale (its only path to new Function under Trusted Types)", "builder.options({ locale: frLocale })"],
    ["axe exclude", "new AxeBuilder({ page }).exclude('#ad')"],
  ])("given %s, then the guard names it", (_name, text) => {
    expect(disablingForms(text)).not.toEqual([]);
  });

  it("given ordinary testkit code, then the guard finds nothing", () => {
    expect(disablingForms("const builder = new AxeBuilder({ page }).withTags(TAGS);\nconst offset = 2;")).toEqual([]);
  });

  it("given the testkit's own sources, fixtures and configs, then none disables a rule", () => {
    const hits = files(ROOT)
      .map((p) => relative(ROOT, p))
      .filter((p) => p !== SELF && /\.(ts|mts|cts|js|mjs|cjs|json|css|html)$/.test(p))
      .flatMap((p) => disablingForms(readFileSync(join(ROOT, p), "utf8")).map((form) => `${p}: ${form}`));
    expect(hits).toEqual([]);
  });

  it("given the testkit's folder, then there is no html-validate or axe config file to switch a rule off", () => {
    const configs = files(ROOT)
      .map((p) => relative(ROOT, p))
      .filter((p) => /(^|\/)(\.htmlvalidate(\.[a-z]+)?|\.html-validate[a-z.]*|\.axerc[a-z.]*|axe\.config\.[a-z]+)$/i.test(p));
    expect(configs).toEqual([]);
  });

  it("given suite options with a key the testkit does not know (a way to pass a rules or locale option), then the suite refuses them", () => {
    expect(() => checkSuiteOptions({ ...cleanSite, rules: { "color-contrast": { enabled: false } } })).toThrow(/unknown option.*rules/);
    expect(() => checkSuiteOptions({ ...cleanSite, axeOptions: {} })).toThrow(/unknown option.*axeOptions/);
    expect(() => checkSuiteOptions(cleanSite)).not.toThrow();
  });
});
