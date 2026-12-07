// The markup check (D-121 layer 1): html-validate over a render function's
// output with its recommended, a11y and document presets, as they come. No
// filesystem, so a Worker's own tests can call it. Errors are values.

import { HtmlValidate, StaticConfigLoader } from "html-validate";
import type { Finding } from "./findings.ts";

const validator = new HtmlValidate(
  new StaticConfigLoader({ extends: ["html-validate:recommended", "html-validate:a11y", "html-validate:document"] }),
);

// An inline directive in rendered HTML would switch a rule off from inside
// the page; it is refused, and the page is still checked as if it weren't there.
const DIRECTIVE = /<!--\s*\[html-validate-(?:disable|enable)[^\]]*\]/i;

export async function checkMarkup(html: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  if (DIRECTIVE.test(html)) {
    findings.push({ check: "markup", page: "", mode: "", rule: "directive", selector: "(comment)", help: "https://html-validate.org/usage/#inline-configuration", message: "html-validate directives are not allowed in rendered HTML (D-121)" });
  }
  const report = await validator.validateString(html.replace(new RegExp(DIRECTIVE.source, "gi"), "<!-- removed"));
  for (const result of report.results) {
    for (const m of result.messages) {
      findings.push({ check: "markup", page: "", mode: "", rule: m.ruleId, selector: m.selector ?? `line ${m.line}`, help: m.ruleUrl ?? "https://html-validate.org/rules/", message: m.message });
    }
  }
  return findings;
}
