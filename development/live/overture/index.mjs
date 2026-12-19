// Overture on staging (FU-480): the privacy notice, the terms, their Markdown
// twins and a file of the page shell's SRI manifest answer 200 through
// staging's Access, so a site config that doesn't reach Overture shows on
// staging before production (CAD-0005's launch found it in production).
// Read-only; production's own check is production.legal-pages.
import ASSETS from "../../../edge/packages/site-shell/asset-manifest.json" with { type: "json" };
import { fail, guarded, pass } from "../fermata/scenarios.mjs";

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
    // OVT-0006: the chat page is served on staging before the chat is wired
    // there; OVT-0007 changes this to the configured state when it wires it.
    id: "overture.chat-page",
    title: "Given staging, where the chat isn't wired yet, when /chat is requested through Access, then it answers 200 saying the chat isn't available, with no question box, under the chat page's CSP",
    boundary: "B17",
    environments: ["staging"],
    needs: ["access"],
    targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
    run: guarded(async (ctx) => {
      const res = await ctx.http.request(ctx.url("/chat"), { withAccess: true });
      if (res.status !== 200) return fail(`/chat answered ${res.status}`);
      const problems = [];
      if (!res.body.includes("The chat isn&#39;t available right now.")) problems.push("it doesn't say the chat isn't available");
      if (/<textarea\b/.test(res.body)) problems.push("it shows a question box");
      if (!/script-src [^;]*https:\/\/challenges\.cloudflare\.com/.test(res.header("content-security-policy") ?? "")) problems.push("its CSP doesn't allow Turnstile's script");
      return problems.length ? fail(`/chat: ${problems.join("; ")}`) : pass("/chat answered 200, the chat not available, under the chat page's CSP");
    }),
  },
];
