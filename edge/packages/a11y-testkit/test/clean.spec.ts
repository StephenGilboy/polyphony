// The suite builder a Worker uses (Interface): a11ySuite(site) defines the
// whole matrix as Playwright tests. Run here on the clean fixture, it must
// pass in every engine.
import { a11ySuite } from "../src/browser/index.ts";
import { cleanSite } from "../fixtures/site.ts";

a11ySuite(cleanSite);
