// robots.txt (FU-909, D-119): the exact words crawlers read. Pure.
import { describe, expect, it } from "vitest";
import { ROBOTS_TEXT, robotsText } from "../../src/domain/robots.ts";

describe("given a crawler that asks for the rules", () => {
  it("then everyone may read the site, for search and for answers but not for training, and the training crawlers are asked to stay away", () => {
    expect(ROBOTS_TEXT).toBe(
      [
        "User-agent: *",
        "Content-Signal: search=yes, ai-input=yes, ai-train=no",
        "Allow: /",
        "",
        "User-agent: Amazonbot",
        "User-agent: Applebot-Extended",
        "User-agent: Bytespider",
        "User-agent: CCBot",
        "User-agent: ClaudeBot",
        "User-agent: GPTBot",
        "User-agent: meta-externalagent",
        "Disallow: /",
        "",
      ].join("\n"),
    );
  });

  // D-119 allows answer engines. Google-Extended covers Gemini's answers as well as training, so it is not in the list.
  it.each(["Google-Extended", "Googlebot", "bingbot", "Applebot", "OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Amzn-SearchBot"])("then %s, which searches or answers, is not turned away", (agent) => {
    expect(ROBOTS_TEXT.toLowerCase().split("\n")).not.toContain(`user-agent: ${agent.toLowerCase()}`);
  });
});

describe("given the feeds (FUG-0010, D-440)", () => {
  it("then while they are offered the Atom feed is the sitemap, after the same rules, and else there is no such line", () => {
    expect(robotsText("https://example.com/feed.xml")).toBe(`${ROBOTS_TEXT}\nSitemap: https://example.com/feed.xml\n`);
    expect(robotsText(null)).toBe(ROBOTS_TEXT);
  });
});
