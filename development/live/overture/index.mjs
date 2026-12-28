// Overture on staging (FU-480): the privacy notice, the terms, their Markdown
// twins and a file of the page shell's SRI manifest answer 200 through
// staging's Access, so a site config that doesn't reach Overture shows on
// staging before production (CAD-0005's launch found it in production).
// Read-only; production's own check is production.legal-pages. The chat's
// staging checks (OVT-0007) are in chat.mjs, the home page's in
// home.mjs (OVT-0011) and doors.mjs (OVT-0017), a draft's page in draft.mjs
// (FUG-0019), and the tags for search engines and link previews in head.mjs
// (OVT-0016).
import ASSETS from "../../../edge/packages/site-shell/asset-manifest.json" with { type: "json" };
import { fail, guarded, pass } from "../fermata/scenarios.mjs";
import { chatScenarios } from "./chat.mjs";
import { checkDoors } from "./doors.mjs";
import { checkDraft } from "./draft.mjs";
import { checkHeads } from "./head.mjs";
import { checkHome } from "./home.mjs";
import { checkRobots } from "./robots.mjs";

export const scenarios = [
  {
    id: "overture.legal-pages",
    title: "Given staging, when the privacy notice, the terms, their Markdown twins and a page shell asset are requested through Access, then each answers 200",
    boundary: "B19",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded(async (ctx) => {
      const files = Object.keys(ASSETS.files ?? {});
      if (ASSETS.path !== "/connect/assets/" || files.length === 0) return fail("the page shell's asset manifest names no file under /connect/assets/");
      const bad = [];
      const good = [];
      for (const path of ["/privacy", "/privacy.md", "/terms", "/terms.md", `${ASSETS.path}${files[0]}`]) {
        const res = await ctx.http.request(ctx.url(path), { withAccess: true });
        (res.status === 200 ? good : bad).push(`${path} answered ${res.status}`);
      }
      return bad.length ? fail(bad.join("; ")) : pass(good.join("; "));
    }),
  },
  {
    id: "overture.robots",
    title: "Given staging, when /robots.txt is requested through Access, then it answers 200 with exactly Overture's text",
    boundary: "B19",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded((ctx) => checkRobots(ctx, { withAccess: true })),
  },
  {
    id: "overture.page-heads",
    title: "Given staging, when each fixed page and its Markdown twin is requested through Access, then the page names one address of its own, its Open Graph tags, a picture that answers and a description where it has an opening paragraph, and the twin names its page",
    boundary: "B16",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded((ctx) => checkHeads(ctx, { withAccess: true })),
  },
  {
    id: "overture.home-page",
    title: "Given staging's home Page, when / and /index.md are requested through Access, then each is composed from it, with the MCP URL, the chat link and a Panel, and a page nobody published is a 404",
    boundary: "B25",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded((ctx) => checkHome(ctx)),
  },
  {
    id: "overture.home-doors",
    title: "Given staging's home Page, when each link on / to the site itself is requested through Access, then it answers 200 and a fragment names an id on its page; while the site is paused, the result says so",
    boundary: "B25",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded((ctx) => checkDoors(ctx, { withAccess: true, pageRequired: true })),
  },
  {
    id: "overture.draft-link",
    title: "Given staging, when a draft link that nobody made is opened through Access, then the draft page's own 404 answers, which nothing keeps, indexes or frames, and no script runs on it",
    boundary: "B16",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded((ctx) => checkDraft(ctx, { withAccess: true })),
  },
  ...chatScenarios,
];
