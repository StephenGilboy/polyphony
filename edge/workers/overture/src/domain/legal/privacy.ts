// The privacy notice (OVT-0009, D-143): pure, built from facts the code
// holds, so changing one changes the page. It lists only the components
// deployed here (LIVE_COMPONENTS), each with what it collects, why, how long
// it is kept (Counterpoint's retention table and Fermata's lifetimes) and who
// processes it. Wording only the Owner can commit to (Q1 to Q4) stays neutral
// until he answers. No limit number appears (D-06).
import type { Lifetimes, SiteConfig } from "../config.ts";
import { siteFooter } from "../compose/spine.ts";
import { STATUS_PAGE, grantsHref, type Block, type Inline, type PageAssets, type PageView, type Section } from "../home.ts";
import { ACCENTS } from "../accents.ts";
import { COMPONENTS, COPY_DAYS, COPY_DAYS_MOST, FACTS, FORGET_ME_MISSES_MESSAGES, REQUEST_LOG_DAYS, type Component, type CountsFrom, type RetentionRow } from "./facts.ts";

export interface PrivacyPage {
  readonly title: string;
  readonly origin: string;
  readonly siteName: string;
  readonly ownerName: string;
  readonly live: readonly Component[];
  readonly lifetimes: Lifetimes;
  readonly jurisdiction: string;
  readonly contactHref: string;
  /** Fermata's Grants page, on the MCP URL's host (where Forget me is); null when the MCP URL doesn't parse. */
  readonly grantsHref: string | null;
  /** Counterpoint's retention table, as the shell read it. */
  readonly retention: readonly RetentionRow[];
  /** Whether the footer has the Posts (FUG-0010). */
  readonly postsPage: boolean;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
}

export function privacyPage(config: SiteConfig, assets: PageAssets, retention: readonly RetentionRow[], postsPage = false): PrivacyPage {
  return {
    title: `Privacy notice - ${config.siteName}`,
    origin: config.origin,
    siteName: config.siteName,
    ownerName: config.ownerName,
    live: COMPONENTS.filter((c) => config.live.includes(c)),
    lifetimes: config.lifetimes,
    jurisdiction: config.jurisdiction,
    contactHref: config.contactHref,
    grantsHref: grantsHref(config.mcpUrl),
    retention,
    postsPage,
    accents: ACCENTS,
    assets,
  };
}

const UNITS = [
  [86_400, "day"],
  [3_600, "hour"],
  [60, "minute"],
  [1, "second"],
] as const;

/** Whole seconds in the largest unit that divides them: 86400 is "1 day", 90 is "90 seconds". */
export function duration(seconds: number): string {
  const [size, unit] = UNITS.find(([size]) => seconds % size === 0) ?? [1, "second"];
  const n = seconds / size;
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

const FROM: Readonly<Record<CountsFrom, string>> = {
  created: "after it is made",
  last_grant_ended: "after your last Grant ends",
  written: "after it is written",
  grant_ended: "after the Grant ends",
};

const t = (text: string): Inline => ({ kind: "text", text });
const strong = (text: string): Inline => ({ kind: "strong", text });
const para = (...inline: Inline[]): Block => ({ kind: "paragraph", inline });

function row(r: RetentionRow): Inline[] {
  return [strong(`${duration(r.keep_hours * 3_600)} ${FROM[r.counts_from]}:`), t(` ${r.holds}.`)];
}

function lifetimes(l: Lifetimes): Block {
  return para(
    strong("Lifetimes:"),
    t(` a sign-in link works for ${duration(l.sign_in_link)}. A Visitor's Grant lasts ${duration(l.grant_visitor)} and the Owner's ${duration(l.grant_owner)}; an access token lasts at most ${duration(l.access_token)}.`),
  );
}

function component(c: Component, model: PrivacyPage): Section {
  const f = FACTS[c];
  const rows = model.retention.filter((r) => f.retention.includes(r.record));
  const blocks: Block[] = [];
  if (f.collects.length > 0) blocks.push(para(t("What it collects:")), { kind: "list", items: f.collects.map((x) => [t(x)]) });
  blocks.push(para(strong("Why:"), t(` ${f.why}`)));
  blocks.push(para(t("How long it is kept:")), { kind: "list", items: [...rows.map(row), ...f.kept.map((k) => [t(k)])] });
  if (c === "fermata") blocks.push(lifetimes(model.lifetimes));
  blocks.push(para(strong("Who processes it:"), t(` ${f.processors}`)));
  return { id: c, level: 2, heading: f.name, place: "main", blocks };
}

export function privacySections(model: PrivacyPage): Section[] {
  return [
    {
      id: "privacy",
      level: 1,
      heading: "Privacy notice",
      place: "main",
      blocks: [
        { kind: "paragraph", role: "lead", inline: [t(`What this site collects about you, why, how long it is kept, who processes it and how it is deleted. ${model.ownerName} runs this site.`)] },
        para(t("Nothing is sold, and nothing is used for advertising.")),
        para(t("Back to "), { kind: "page", label: "the home page", path: "/" }, t(".")),
      ],
    },
    ...model.live.map((c) => component(c, model)),
    {
      id: "request-logs",
      level: 2,
      heading: "Request logs",
      place: "main",
      blocks: [
        para(
          t(
            `Each part of this site writes a line for each request: what kind of request it was and how it ended, and for a call from your agent, your SubjectId, the Grant's id and the name of the Tool called. A line never holds your network address, your email address or what you asked. Cloudflare keeps these lines for up to ${REQUEST_LOG_DAYS} days.`,
          ),
        ),
      ],
    },
    {
      id: "deleting",
      level: 2,
      heading: "Deleting your data",
      place: "main",
      blocks: [
        para(t("Records are deleted on the schedule above.")),
        ...(model.live.includes("fermata") ? [para(t("You can see and revoke your connections on the Grants page, where you sign in."))] : []),
        // Forget me (FER-0010, FU-642): on the Grants page, once signed in there.
        ...(model.live.includes("fermata") && model.grantsHref !== null
          ? [para(t("To remove your data now, sign in to the "), { kind: "link", label: "Grants page", href: model.grantsHref }, t(" and press Forget me there: every connection is revoked and your email address is deleted at once. The Audit log keeps its entries under your SubjectId, without your address, until they age out."), ...(model.live.includes("motif-antiphon") ? [t(` ${FORGET_ME_MISSES_MESSAGES}`)] : []))]
          : []),
        // What Forget me can't reach at once (OPS-0005, D-398), wherever copies are made.
        ...(model.live.includes("fermata") && model.live.includes("backup")
          ? [
              para(
                t(
                  `Sealed copies made before you pressed it still hold your address until they are deleted, up to about ${COPY_DAYS} days later (${COPY_DAYS_MOST} at the most). If a copy is ever put back, everyone who has used Forget me since it was made is removed again. If this site ever lost everything at once, the record of those requests included, a request made since the last good copy may need making again.`,
                ),
              ),
            ]
          : []),
      ],
    },
    {
      id: "contact",
      level: 2,
      heading: "Contact",
      place: "main",
      blocks: [para(t("Contact: "), { kind: "link", label: model.contactHref, href: model.contactHref }), para(t(`Jurisdiction: ${model.jurisdiction}`))],
    },
    siteFooter({ statusPage: STATUS_PAGE, postsPage: model.postsPage }),
  ];
}

export function privacyView(model: PrivacyPage): PageView {
  return { title: model.title, origin: model.origin, path: "/privacy", siteName: model.siteName, accents: model.accents, assets: model.assets, sections: privacySections(model) };
}
