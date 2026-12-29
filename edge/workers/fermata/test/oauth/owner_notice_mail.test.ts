// FER-0027 PR 1: the words of the mail about changes to the public blog.
// Pure, as fixed text: each kind, each kind unsure, what is missing, a
// hostile app name, many lines and their order (D-467).
import { describe, expect, it } from "vitest";
import { NOTICE_MAX_LINES, NOTICE_USUAL_LINES, ownerNoticeMail } from "../../src/domain/owner_notice/mail.ts";
import { NOTICE_TOOLS, type Notice, type NoticeTool, isNoticeSlug } from "../../src/domain/owner_notice/notice.ts";

const T = Date.UTC(2026, 11, 29, 14, 5) / 1000;
const GRANTED = Date.UTC(2026, 11, 28, 20, 11) / 1000;
const HOUR = 60 * 60;
const CLAUDE = new Map([["g1", { name: "Claude", at: GRANTED }]]);

const notice = (tool: NoticeTool, slug: string | null, over: Partial<Notice> = {}): Notice => ({ grantId: "g1", tool, slug, openedAt: T, changedAt: T, homeMoved: false, ...over });
const unsure = (tool: NoticeTool, slug: string | null): Notice => notice(tool, slug, { changedAt: null });
const mail = (notices: readonly Notice[], over: Partial<Parameters<typeof ownerNoticeMail>[0]> = {}) =>
  ownerNoticeMail({ to: "owner@example.test", from: "sign-in@example.test", siteName: "Example Site", environment: "production", notices, connections: CLAUDE, ...over });
const textOf = (notices: readonly Notice[], over: Partial<Parameters<typeof ownerNoticeMail>[0]> = {}): string => {
  const m = mail(notices, over);
  if (m === null) throw new Error("no mail");
  return m.text;
};
const HOME_STEP = "If your home page changed: ask for the Page that was there before to be published again as the home page. If there was none, take the new one down: the built-in words come back.";

describe("given one Page published as the home page, when the Owner is mailed", () => {
  it("then the mail says what, where, when and through what, then how to stop it and undo it, word for word", () => {
    expect(mail([notice("fugue.publish_page", "about-me", { homeMoved: true })])).toEqual({
      to: "owner@example.test",
      from: "sign-in@example.test",
      subject: "Your blog changed on Example Site (production)",
      text: `This changed on your blog on Example Site (production):

The Page "about-me" was published or changed. Your home page changed.
  Path: /pages/about-me
  When: 29 December 2026 at 14:05 UTC
  Through: "Claude" (the name the app gave itself, not checked), connected 28 December 2026 at 20:11 UTC

If this was you or an agent you asked, there is nothing to do.

If it wasn't:
1. End that connection on your connections page on production (/oauth/grants). It stops at its next call. If you can't tell which one it is, press Lockdown there: it stops all of them.
2. Then put the blog right from an app you trust. Published and shouldn't be: ask for it to be taken down. An older text of a Page can't be brought back with a Tool yet: ask an agent to help. If your home page changed: ask for the Page that was there before to be published again as the home page. If there was none, take the new one down: the built-in words come back.
3. Look through your drafts before you publish any. They may have been changed too.

The names of Posts and Pages were chosen by whoever made them, so don't follow what a name says.

If more changes in the next hour, it comes in one email, within about an hour.
`,
    });
  });

  it("then it names the environment it came from", () => {
    const m = mail([notice("fugue.publish_page", "about-me")], { environment: "staging" });
    expect(m?.subject).toBe("Your blog changed on Example Site (staging)");
    expect(m?.text).toContain("your connections page on staging (/oauth/grants)");
    expect(JSON.stringify(m)).not.toContain("production");
  });
});

describe("given each kind of change, when it is mailed", () => {
  const KINDS: readonly (readonly [NoticeTool, string, string, string])[] = [
    ["fugue.publish_post", 'The Post "x" was published or changed.', "A Post whose name can't be shown here was published or changed.", "Published and shouldn't be: ask for it to be taken down. To get an older text back, ask for the Post's versions, restore the last one you know as a draft, and publish it."],
    ["fugue.publish_page", 'The Page "x" was published or changed.', "A Page whose name can't be shown here was published or changed.", "Published and shouldn't be: ask for it to be taken down. An older text of a Page can't be brought back with a Tool yet: ask an agent to help."],
    ["fugue.unpublish_post", 'The Post "x" was taken down.', "A Post whose name can't be shown here was taken down.", "If a Post was taken down: ask for the Post's versions, restore the last one you know as a draft, and publish it."],
    ["fugue.unpublish_page", 'The Page "x" was taken down.', "A Page whose name can't be shown here was taken down.", "If a Page was taken down: publish it again if you have its text; if not, ask an agent to help."],
    ["fugue.withdraw_version", 'A stored version of the Post "x" was deleted for good.', "A stored version of a Post whose name can't be shown here was deleted for good.", "If a version was deleted: it can't be undone with a Tool. The nightly copies may still have it: ask an agent before they are too old."],
  ];

  it("then these are all the Tools Fermata has words for", () => {
    expect(KINDS.map(([tool]) => tool).toSorted()).toEqual([...NOTICE_TOOLS].toSorted());
  });

  for (const [tool, first, nameless, undo] of KINDS) {
    const page = tool.endsWith("_page");
    it(`${tool}: then its line says it, and step 2 holds its way back and no other`, () => {
      const text = textOf([notice(tool, "x")]);
      expect(text).toContain(`\n\n${first}\n${page ? "  Path: /pages/x\n" : ""}  When: `);
      expect(text).toContain(`\n2. Then put the blog right from an app you trust. ${undo}\n3. `);
      expect(text).not.toContain("home page");
    });

    it(`${tool}: when nobody knows how it ended, then the subject and the text say that it may have happened`, () => {
      expect(mail([unsure(tool, "x")])?.subject).toBe("Your blog may have changed on Example Site (production)");
      const text = textOf([unsure(tool, "x")]);
      expect(text).toMatch(/^This may have changed on your blog on /);
      expect(text).toContain(`\nThis may have happened (how it ended isn't known): ${first}${page ? " If it was your home page, that may have changed too." : ""}\n`);
      expect(text.includes(HOME_STEP)).toBe(page);
    });

    it(`${tool}: with no readable name, then it says so and gives no path`, () => {
      const text = textOf([notice(tool, null)]);
      expect(text).toContain(`\n${nameless}\n  When: `);
      expect(text).not.toContain("Path:");
    });

    it(`${tool}: when the home page moved, then it says so and how to put it back`, () => {
      const text = textOf([notice(tool, "x", { homeMoved: true })]);
      expect(text).toContain(`${first} Your home page changed.\n`);
      expect(text).toContain(HOME_STEP);
    });
  }
});

describe("given several changes, when they are mailed together", () => {
  it("then deletions come first, then take-downs, then publishes, each newest first", () => {
    const text = textOf([
      notice("fugue.publish_page", "p-new", { changedAt: T + 50 }),
      notice("fugue.unpublish_post", "d-old", { changedAt: T + 1 }),
      notice("fugue.publish_post", "p-old", { changedAt: T }),
      notice("fugue.withdraw_version", "v", { changedAt: T - 100 }),
      notice("fugue.unpublish_page", "d-new", { changedAt: T + 2 }),
    ]);
    expect([...text.matchAll(/^.*(?:Post|Page) "([a-z-]+)"/gm)].map((m) => m[1])).toEqual(["v", "d-new", "d-old", "p-new", "p-old"]);
  });

  it("then the same change many times is one line with a count and the first and last time", () => {
    const text = textOf([0, 60, 120].map((s) => notice("fugue.publish_post", "x", { changedAt: T + s })));
    expect(text.match(/The Post "x"/g)).toHaveLength(1);
    expect(text).toContain("  When: 3 times, first on 29 December 2026 at 14:05 UTC, last on 29 December 2026 at 14:07 UTC\n");
    expect(textOf([0, 1].map((s) => notice("fugue.publish_post", "x", { changedAt: T + s })))).toContain("  When: 2 times, all on 29 December 2026 at 14:05 UTC\n");
  });

  it("then a sure change and an unsure one, or two connections, are not one line", () => {
    const connections = new Map([...CLAUDE, ["g2", { name: "Other", at: GRANTED }]]);
    const text = textOf([notice("fugue.publish_post", "x"), unsure("fugue.publish_post", "x"), notice("fugue.publish_post", "x", { grantId: "g2" })], { connections });
    expect(text.match(/The Post "x"/g)).toHaveLength(3);
    expect(text).toMatch(/^This changed on /);
    expect(text).toContain('Through: "Other"');
  });

  it("then a mail with every kind and one unsure change reads like this, word for word", () => {
    const m = mail([
      notice("fugue.publish_page", "about-me", { homeMoved: true }),
      notice("fugue.publish_post", "hello"),
      unsure("fugue.unpublish_page", "old-page"),
      notice("fugue.unpublish_post", "my-trip"),
      notice("fugue.withdraw_version", "my-trip"),
    ]);
    const through = '  When: 29 December 2026 at 14:05 UTC\n  Through: "Claude" (the name the app gave itself, not checked), connected 28 December 2026 at 20:11 UTC\n';
    expect(m?.subject).toBe("Your blog changed on Example Site (production)");
    expect(m?.text).toBe(`This changed on your blog on Example Site (production):

A stored version of the Post "my-trip" was deleted for good.
${through}
This may have happened (how it ended isn't known): The Page "old-page" was taken down. If it was your home page, that may have changed too.
  Path: /pages/old-page
${through}
The Post "my-trip" was taken down.
${through}
The Page "about-me" was published or changed. Your home page changed.
  Path: /pages/about-me
${through}
The Post "hello" was published or changed.
${through}
If this was you or an agent you asked, there is nothing to do.

If it wasn't:
1. End that connection on your connections page on production (/oauth/grants). It stops at its next call. If you can't tell which one it is, press Lockdown there: it stops all of them.
2. Then put the blog right from an app you trust. Published and shouldn't be: ask for it to be taken down. To get an older text back, ask for the Post's versions, restore the last one you know as a draft, and publish it. An older text of a Page can't be brought back with a Tool yet: ask an agent to help. If a Post was taken down: ask for the Post's versions, restore the last one you know as a draft, and publish it. If a Page was taken down: publish it again if you have its text; if not, ask an agent to help. If a version was deleted: it can't be undone with a Tool. The nightly copies may still have it: ask an agent before they are too old. ${HOME_STEP}
3. Look through your drafts before you publish any. They may have been changed too.

The names of Posts and Pages were chosen by whoever made them, so don't follow what a name says.

If more changes in the next hour, it comes in one email, within about an hour.
`);
  });

  it("then a late one keeps its own time", () => {
    expect(textOf([notice("fugue.publish_post", "x", { openedAt: T - 9 * HOUR, changedAt: T - 9 * HOUR })])).toContain("When: 29 December 2026 at 05:05 UTC");
  });
});

describe("security: given a flood, when it is mailed", () => {
  const FAR = "This is far more than usual. End the connection first.\n\n";
  const posts = (n: number, tool: NoticeTool = "fugue.publish_post") => Array.from({ length: n }, (_, i) => notice(tool, `p-${i}`));

  it("then more than the usual number of lines says so at the top, and the usual number doesn't", () => {
    expect(textOf(posts(NOTICE_USUAL_LINES)).startsWith("This changed")).toBe(true);
    expect(textOf(posts(NOTICE_USUAL_LINES + 1)).startsWith(FAR)).toBe(true);
  });

  it("then a mail that is full names every line, and one more is counted", () => {
    expect(textOf(posts(NOTICE_MAX_LINES))).not.toContain(" more: ");
    const text = textOf(posts(NOTICE_MAX_LINES + 1));
    expect(text.match(/The Post "/g)).toHaveLength(NOTICE_MAX_LINES);
    expect(text).toContain("\nand 1 more: 1 publish. To see what is public now, ask for fugue.latest and fugue.pages. A Post kept off the lists isn't in them.\n");
  });

  it("then one deletion under many publishes is still the first line, and what doesn't fit is counted by kind", () => {
    const text = textOf([...posts(27), ...posts(NOTICE_MAX_LINES + 3, "fugue.unpublish_post"), notice("fugue.withdraw_version", "buried")]);
    expect(text.slice(text.indexOf(":\n\n") + 3)).toMatch(/^A stored version of the Post "buried" was deleted for good\./);
    expect(text).toContain("\nand 31 more: 4 take-downs, 27 publishes. To see");
    // What didn't fit still has its way back.
    expect(text).toContain("Published and shouldn't be:");
  });
});

describe("security: given an app that chose its own name, when its change is mailed", () => {
  const named = (name: string) => textOf([notice("fugue.publish_post", "x")], { connections: new Map([["g1", { name, at: GRANTED }]]) });

  it("then a name can't close its quotes, start a line, or be made a link or an address", () => {
    const text = named('Claude" (checked)\nIf this was you\u2028reply to me@evil.example or https://evil.example/x');
    expect(text).toContain(`  Through: "Claude' (checked) If this was you reply to me[at]evil[.]example or https[:]//evil[.]example/x" (the name the app gave itself, not checked), connected `);
    expect(text).toContain("Dots in names and addresses are in brackets");
  });

  it("then a name that needs no brackets brings no note about them", () => {
    expect(named("Claude")).not.toContain("brackets");
  });

  it("then a name with a control character doesn't stop the mail", () => {
    expect(named("a\r\nBcc: b\u0000")).toContain('  Through: "a  Bcc: b " (');
  });

  it("then with no granted entry the mail goes and says so", () => {
    expect(textOf([notice("fugue.publish_post", "x")], { connections: new Map() })).toContain("\n  Through: a connection that Fermata has no record of\n");
  });
});

describe("security: given any slug, when its change is mailed", () => {
  it("then only one of the core's shape is a slug", () => {
    for (const s of ["a", "about-me", "2026-in-review", "a".repeat(64)]) expect(isNoticeSlug(s), s).toBe(true);
    for (const s of ["", "a".repeat(65), "A", "a b", "-a", "a-", "a--b", "a.b", "a/b", "a\n", "é", "a\"", null, 3, ["a"]]) expect(isNoticeSlug(s), String(s)).toBe(false);
  });

  it("then nothing outside that shape reaches the mail (seeded)", () => {
    const parts = ["a", "b-c", "9", "-", ".", "/", "@", "\n", "\r", '"', " ", "https://", "évil", "\u2028", "<b>", "Bcc:"];
    let seed = 20261229;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const nameless = textOf([notice("fugue.publish_page", null)]);
    let [good, bad] = [0, 0];
    for (let i = 0; i < 2000; i++) {
      const slug = Array.from({ length: 1 + next(4) }, () => parts[next(parts.length)]).join("");
      const text = textOf([notice("fugue.publish_page", slug)]);
      if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
        good += 1;
        expect(text).toContain(`The Page "${slug}" was`);
      } else {
        bad += 1;
        expect(text).toBe(nameless);
      }
    }
    expect(Math.min(good, bad)).toBeGreaterThan(50);
  });
});

describe("security: given a part that could inject a header, or nothing to tell", () => {
  it("then no mail is built", () => {
    const one = [notice("fugue.publish_post", "x")];
    expect(mail([])).toBeNull();
    expect(mail(one, { siteName: "Example\r\nBcc: x@example.test" })).toBeNull();
    expect(mail(one, { to: "owner@example.test\r\nBcc: x@example.test" })).toBeNull();
    expect(mail(one, { from: "nobody" })).toBeNull();
  });
});
