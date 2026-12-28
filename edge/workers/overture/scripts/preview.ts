// Draws the picture shared links show (OVT-0016): 1200 by 630, the Prompt
// look, the site's icon and PICTURE_LINE. It takes no config and holds no
// name or host, because every Owner's site serves the file (D-104). Run it
// after a change to the icon, the words or the look, look at the result, and
// then run `pnpm run manifest`. Another Chromium draws the edges of the
// letters a little differently, so no test compares the bytes.
//   node scripts/preview.ts <JetBrainsMono-Bold.ttf>
// The font is JetBrains Mono (OFL 1.1), from its own releases or a system
// package; it isn't kept here. CHROMIUM names another browser than
// Playwright's own.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { PICTURE, PICTURE_LINE } from "../src/domain/head.ts";

const ASSETS = new URL("../public/connect/assets/", import.meta.url);
const font = process.argv[2];
if (font === undefined) throw new Error("usage: node scripts/preview.ts <JetBrainsMono-Bold.ttf>");

const { width, height } = PICTURE;
const page = `<!DOCTYPE html><style>
@font-face { font-family: Look; src: url(data:font/ttf;base64,${readFileSync(font).toString("base64")}); }
body { margin: 0; width: ${width}px; height: ${height}px; position: relative; background: #2b2b2b; }
svg { position: absolute; left: 72px; top: 64px; width: 104px; }
p { position: absolute; left: 72px; right: 72px; top: 228px; margin: 0; font: 72px/1.24 Look; color: #dfe6ee; }
div { position: absolute; left: 0; right: 0; bottom: 0; height: 14px; background: #a5a5ff; }
</style>${readFileSync(new URL("favicon.svg", ASSETS), "utf8")}<p>${PICTURE_LINE}</p><div></div>`;

const own = process.env["CHROMIUM"];
const browser = await chromium.launch(own === undefined ? {} : { executablePath: own });
try {
  const tab = await browser.newPage({ viewport: { width, height } });
  await tab.setContent(page);
  if ((await tab.evaluate("document.fonts.ready.then((f) => [...f].map((x) => x.status).join())")) !== "loaded") throw new Error("the font didn't load");
  const file = fileURLToPath(new URL("preview.png", ASSETS));
  writeFileSync(file, await tab.screenshot({ type: "png" }));
  console.log(`wrote ${file}`);
} finally {
  await browser.close();
}
