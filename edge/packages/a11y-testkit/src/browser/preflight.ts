// Before the tests: launch each engine the run uses once. A launch that
// fails on missing OS libraries says exactly which, and how to get them,
// instead of a stack trace per test (acceptance 13).
import { chromium, firefox, webkit, type FullConfig } from "@playwright/test";

const ENGINES = { chromium, firefox, webkit } as const;

export default async function preflight(config: FullConfig): Promise<void> {
  const wanted = new Set(config.projects.map((p) => p.use.browserName ?? "chromium"));
  const problems: string[] = [];
  for (const [name, engine] of Object.entries(ENGINES)) {
    if (!wanted.has(name as keyof typeof ENGINES)) continue;
    try {
      const browser = await engine.launch({ headless: true });
      await browser.close();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/missing (?:dependencies|libraries)/i.test(message)) {
        const libs = [...new Set(message.match(/\blib[\w.+-]+\.so[\w.]*/g) ?? [])];
        problems.push(
          `${name} can't start: this machine is missing the OS libraries ${libs.length ? libs.join(", ") : "Playwright lists below"}.\n` +
            `  Install them with: sudo pnpm --dir edge/packages/a11y-testkit exec playwright install-deps ${name}\n${message}`,
        );
      } else if (/Executable doesn't exist/i.test(message)) {
        problems.push(`${name} is not installed in target/browsers/trees; run development/scripts/check.sh --only tools\n${message}`);
      } else {
        problems.push(`${name} can't start:\n${message}`);
      }
    }
  }
  if (problems.length > 0) throw new Error(problems.join("\n\n"));
}
