// The a11y step's Playwright config (ACC-0001): the testkit's, with one
// change. The chat page's browser spec (OVT-0006 PR 4) proves Trusted Types
// and the CSP reports Chromium gives, so its plan runs it in Chromium only:
// the other projects leave that file out here, rather than the spec skipping
// itself (a skip on a test fails the review map, D-322).
import { a11yConfig } from "@polyphony/a11y-testkit/browser";

const CHROMIUM_ONLY = ["**/browser/chat.spec.ts"];

const base = a11yConfig();
export default {
  ...base,
  projects: (base.projects ?? []).map((p) => (p.name === "chromium" ? p : { ...p, testIgnore: CHROMIUM_ONLY })),
};
