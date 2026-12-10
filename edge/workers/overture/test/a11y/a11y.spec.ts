// The a11y testkit's suite over Overture's pages (D-121; acceptance 9 and
// 13): axe in every mode, the keyboard walk, reflow, text spacing, 200%
// text, target size, reduced motion, forced colours, the accent check and the
// committed ARIA snapshot, in Chromium, Firefox and WebKit.
import { a11ySuite } from "@polyphony/a11y-testkit/browser";
import { overtureSite } from "../fixtures/a11y-site.ts";

a11ySuite(overtureSite);
