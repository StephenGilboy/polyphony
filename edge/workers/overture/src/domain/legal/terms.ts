// The terms of use (OVT-0009, D-143): short fixed text, the content licence
// from config (D-119, D-130) and the date the words last changed. A test
// pins a hash of the fixed text beside TERMS_CHANGED, so the words can't
// change without the date. Q5 (acceptable use) and Q6 (warranty) stay in
// neutral wording until the Owner answers them. The hash covers the
// footer too, so a new footer link also moves TERMS_CHANGED; the link to
// the Posts is there only while they are offered, and changes no term.
import type { SiteConfig } from "../config.ts";
import { ACCENTS } from "../accents.ts";
import { siteFooter } from "../compose/spine.ts";
import { STATUS_PAGE, type Block, type Inline, type PageAssets, type PageView, type Section } from "../home.ts";

/** When the fixed text below last changed (YYYY-MM-DD). */
export const TERMS_CHANGED = "2026-12-17";

export interface TermsPage {
  readonly title: string;
  readonly origin: string;
  readonly siteName: string;
  readonly ownerName: string;
  readonly licence: string;
  readonly licenceHolder: string;
  readonly changed: string;
  /** Whether the footer has the Posts (FUG-0010). */
  readonly postsPage: boolean;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
}

export function termsPage(config: SiteConfig, assets: PageAssets, postsPage = false): TermsPage {
  return {
    title: `Terms of use - ${config.siteName}`,
    origin: config.origin,
    siteName: config.siteName,
    ownerName: config.ownerName,
    licence: config.licence,
    licenceHolder: config.licenceHolder,
    changed: TERMS_CHANGED,
    postsPage,
    accents: ACCENTS,
    assets,
  };
}

const t = (text: string): Inline => ({ kind: "text", text });
const para = (...inline: Inline[]): Block => ({ kind: "paragraph", inline });
const section = (id: string, heading: string, ...blocks: Block[]): Section => ({ id, level: 2, heading, place: "main", blocks });

export function termsSections(model: TermsPage): Section[] {
  return [
    {
      id: "terms",
      level: 1,
      heading: "Terms of use",
      place: "main",
      blocks: [
        { kind: "paragraph", role: "lead", inline: [t(`These terms cover using this site and its MCP server. ${model.ownerName} runs this site.`)] },
        para(t(`Last changed: ${model.changed}. These terms may change; this date shows when they last did.`)),
        para(t("Back to "), { kind: "page", label: "the home page", path: "/" }, t(".")),
      ],
    },
    section("what", "What this is", para(t(`A personal MCP server: your agent can ask about ${model.ownerName} and use the tools that are public here.`))),
    section("use", "Acceptable use", para(t("Don't attack the service, flood it with requests, or test its security outside its published security policy."))),
    section("warranty", "No warranty", para(t("Answers are provided as they are, without any promise that they are complete or correct."))),
    section("licence", "Content licence", para(t(`Unless it says otherwise, the writing on this site and in its answers is licensed by ${model.licenceHolder} under ${model.licence}. What you send stays yours, and the site's code has its own licence, stated with its source.`))),
    section("privacy-link", "Privacy", para(t("What is collected about you, and for how long, is in the "), { kind: "page", label: "Privacy notice", path: "/privacy" }, t("."))),
    siteFooter({ statusPage: STATUS_PAGE, postsPage: model.postsPage }),
  ];
}

export function termsView(model: TermsPage): PageView {
  return { title: model.title, origin: model.origin, path: "/terms", siteName: model.siteName, accents: model.accents, assets: model.assets, sections: termsSections(model) };
}
