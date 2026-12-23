// robots.txt as Overture serves it (FU-909), compared whole: a missing file,
// a 5xx, or anything put in front of it (Cloudflare's managed robots.txt, a
// zone setting that carries other signals) fails. The text is a copy, not an
// import, so the jobs that hold secrets run nothing more of Overture's;
// development/scripts/tests/live/unit/overture.test.mjs keeps the two equal.
import { fail, pass } from "../fermata/scenarios.mjs";

export const ROBOTS = `User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=no
Allow: /

User-agent: Amazonbot
User-agent: Applebot-Extended
User-agent: Bytespider
User-agent: CCBot
User-agent: ClaudeBot
User-agent: GPTBot
User-agent: meta-externalagent
Disallow: /
`;

/** Asks for /robots.txt with `options` (Access on staging) and says whether it is Overture's own, never what it held. */
export async function checkRobots(ctx, options = {}) {
  const res = await ctx.http.request(ctx.url("/robots.txt"), options);
  if (res.status !== 200) return fail(`/robots.txt answered ${res.status}`);
  if (!/^text\/plain\b/i.test(res.header("content-type") ?? "")) return fail("/robots.txt answered 200, but not as text/plain");
  if (res.body !== ROBOTS) return fail("/robots.txt answered 200, but not with Overture's own text (is Cloudflare's managed robots.txt on for the zone?)");
  return pass("/robots.txt answered 200 with Overture's own text");
}
