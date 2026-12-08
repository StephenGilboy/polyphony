// ACC-0003: the testkit's own screen-readers script, run on a hosted Mac
// (VoiceOver) or Windows machine (NVDA) by screen-readers.sh, with READER
// naming the reader. The clean fixture site finds nothing; each reader defect
// fixture finds exactly the findings stated for that reader. Not part of the
// gate (*.sr.ts is outside the a11y config's testMatch).
import { readerDefectTest, screenReaderSuite } from "../src/browser/readers.ts";
import { cleanSite, readerDefects } from "../fixtures/site.ts";

screenReaderSuite(cleanSite);
for (const fx of readerDefects) readerDefectTest(fx);
