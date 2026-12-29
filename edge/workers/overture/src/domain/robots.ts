// /robots.txt (FU-909, D-119): what crawlers are asked. Pure. The rules are
// fixed text: they need no config and no binding, so they can't fail with either.
//
// Everyone may read the site, for search and for answers, not for training
// (the Content Signals). The crawlers named below collect pages for training;
// they are Cloudflare's managed list (developers.cloudflare.com/bots/
// additional-configurations/managed-robots-txt/, read 2026-12-23) without
// Google-Extended. That token also turns off Gemini's answers from the site
// (developers.google.com/crawling/docs/google-extended, read 2026-12-23),
// which D-119 allows; Google plans a training-only signal for 2027 (FU-913).
//
// The live checks compare the whole body with their own copy
// (development/live/overture/robots.mjs): change both.
const TRAINING_CRAWLERS = ["Amazonbot", "Applebot-Extended", "Bytespider", "CCBot", "ClaudeBot", "GPTBot", "meta-externalagent"] as const;

export const ROBOTS_TEXT = `User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=no
Allow: /

${TRAINING_CRAWLERS.map((name) => `User-agent: ${name}\n`).join("")}Disallow: /
`;

/** The rules, and where the newest Posts are listed (FUG-0010, D-440): the Atom feed's address, or null while no feed is offered or the site's origin isn't known. */
export const robotsText = (sitemap: string | null): string => (sitemap === null ? ROBOTS_TEXT : `${ROBOTS_TEXT}\nSitemap: ${sitemap}\n`);
