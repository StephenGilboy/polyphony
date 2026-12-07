// The no-rule-off guard (D-121): the forms a rule or check could be switched
// off by, in the testkit's own sources and configs. The patterns are written
// so this file does not match itself.

const FORMS: readonly (readonly [string, RegExp])[] = [
  ["axe's disable call", /\bdisable[R]ules\b/],
  ["axe withRules (runs only the listed rules)", /\.withRule[s]\s*\(/],
  ["axe options call", /\.option[s]\s*\(/],
  ["axe exclude", /\.exclud[e]\s*\(/],
  ["a rules option or config key", /["']?\brule[s]\b["']?\s*:/],
  ["an enabled-is-false switch", /\benable[d]["']?\s*:\s*false\b/],
  ["a rule set to off", /["']of[f]["']/],
  ["an axe ignore comment", /axe-ignor[e]/],
  ["an html-validate directive", /html-validate-(?:disabl[e]|enabl[e])/],
  ["an axe language option (its only path to new Function, which Trusted Types refuses)", /\blocal[e]\b/],
];

export function disablingForms(text: string): string[] {
  return FORMS.filter(([, re]) => re.test(text)).map(([name]) => name);
}
