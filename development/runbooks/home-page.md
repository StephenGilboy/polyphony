# The home page from a Fugue Page

The words of `/` come from a Fugue Page that holds the Slot `home` (OVT-0011, D-383, D-402). Your agent writes it with Fugue's Owner Tools, and changing it needs no deploy. The site's name, the connect steps, the chat link, "Elsewhere" and the legal links stay Overture's own. The Page's title is the browser's title, followed by the site's name unless the two are the same. The site config has no words for `/` any more. While no Page holds the Slot, or none can be read, `/` shows only Overture's own parts: the site's name, "Elsewhere", the connect steps, the chat link and the legal links. Nothing there says who you are, and there is no plain page to read, only the chat and the address for an AI app.

## Turn composed pages on

**`PAGES` is the switch, not the `/pages*` route.** It is `on` in staging and production in Overture's `wrangler.jsonc` (D-452). Without it Overture answers `/pages/<slug>` with a 404, whatever is routed to it. With it, every published Page there is public. So before the first production run that carries it, look at what `fugue.pages` lists on production (FU-859 holds that run until it is done).

There is nothing to set for it: the pages' times are constants in Overture's code. The limit on page reads, `POLYPHONY_CADENCE_PAGE_LIMIT`, is a private setting (`deploy.md`).

What a visitor sees:

- `/pages/<slug>` answers for every published Page.
- `/` and `/index.md` ask Cadence on every visit, and always answer 200:

  | What happens | `/` |
  | --- | --- |
  | the home Page can be read | the Page |
  | Fugue fails or is late, and a saved copy is at hand | the copy, marked "as of" |
  | Fugue fails or is late with no saved copy, or is Disabled | Overture's own parts, with "Some parts of this page may be missing right now." |
  | Cadence says nothing in 2.5 seconds, for example a gateway that was asleep, or it fails | the same, and no saved copy helps: nobody could say that Lockdown is off (D-395) |
  | Lockdown is on | Overture's own parts, marked as paused |
  | no home Page is published | Overture's own parts, without that line: nothing is missing |

  So the line now stands for all of your words, where it once stood beside them. A browser never keeps a page with the line, so the next visit asks again.

### The check that production's words are safe

Before production takes a release, `home-words` looks at whether the live Overture may still have its words from the site config. If so, `/` must already come from the home Page, or the release is refused: `production-plan` asks before your approval, and `production` asks again before it changes anything. It only reads. Once production runs PR 7 it passes without asking `/`, so from then on it can't hold back a release that repairs the site.

**Until production runs PR 7, it can.** From PR 7's merge until its release is out, it refuses every production run while Lockdown is on, or while Fugue, Cadence or Overture is down. If something goes wrong in that time and a fix must go out, revert PR 7 on `main`, alone or in the same pull request as the fix. The check goes with it. **Leave Lockdown on:** never lift it only to get a release through.

| `home-words: refused:` | What to do |
| --- | --- |
| `/ still shows the site config's words` | publish the home Page on production (below), or run the deploy again if a gateway was only slow. If Lockdown is on, wait until it is lifted for its own reasons, or revert PR 7 as above |
| `/ came without the polyphony-home-source header` | production runs an Overture from before Fugue Pages: release one with composed pages first |
| `/ answered <status>`, `/ didn't answer` | run the deploy again. If production is down, revert PR 7 as above, with the fix |

FU-870 takes this check and the header away once production runs the version without the config's words.

## Write the first Pages

Both environments have had theirs since 2026-12-26; a later version goes the same way. There are two: the plain page that the third door leads to, at `/pages/about`, and the home page. **The plain page goes first**, so that no door ever leads nowhere. Do both on staging first.

**The sign-in.** Your agent needs your Owner sign-in with the Scopes `fugue:write` and `fugue:read_private`. Add both to the pinned list first (`owner-sign-in.md`), and answer "No, only me" on the consent page. Without them the Tools below don't show at all.

**The app asks you before anything changes (FUG-0018).** Publishing a Page, moving the home page and taking a Page down each show a box in the app: what would happen, whether it is new or a change, its size, what happens to the home page, the slug and the title. Submit (Claude, and Claude Code's desktop app) or Accept (Claude Code in a terminal) does it. Decline changes nothing, and so does leaving the box alone: the question ends after ten minutes, and the draft stays. "Always allow" doesn't skip the box, because Fugue asks, not the app. Claude Code shows only the first lines of a box, so read the draft in step 3, before you publish. So nothing can be published or taken down from an app that shows no such box, from Cowork where it is separate from the chat, or from a scheduled run with nobody there. The answer there is `cannot_ask`, or the question stays unanswered. That isn't a fault, and drafting still works.

**Production waits for your yes.** Read both Pages on staging first, because on production a visitor sees them at once.

For each Page:

1. Ask `fugue.pages` for the Page index's `generation` (0 if no Page was ever published) and for the Page's last `revision`.
2. Store the draft with `fugue.draft_page`, with the next `revision`. A refused draft lists each finding and stores nothing. The likely one is `vague_link_text`: a link must say where it goes, so "Read more" or "here" is refused.
3. Open the link in the answer and read the page: it is the whole draft, with a four-digit code at the top (FUG-0019). Then ask for `fugue.show_page_draft`, and for the home page with `"slot": "home"`. It says which version it is and which Slot would move.
4. Publish with `fugue.publish_page`: the slug, that version and `replaces` (the generation from step 1). The home page also gets `"slot": "home"`. The app then asks you, and only your yes publishes. Say yes only if the question names this site's host and the code on the page you read. The answer `replaces_stale` means that something was published since step 1, and that this call published nothing. Ask `fugue.pages` again. If it lists your own version as published, the first try went through and only its answer was lost: there is nothing left to do. Otherwise do step 3 again, and publish with the new generation.
5. Look at the result. The plain page: open it, and follow its link to `/`. The home page: open `/` on a wide screen and on a phone, and `/index.md`; press each door's button. `/` now answers with the header `polyphony-home-source: page`.

**If the home page looks wrong on production,** publish the last good words again, with a higher revision ("Take words back"), and look for the reason after that. Unpublishing takes every word of yours off `/`, so keep it for words that must go at once. Leave the plain page up: it does no harm by itself, and a visitor may have it open.

**What a search result and a shared link show (OVT-0016).** They use the Page's title, and its first paragraph as the description, so write a first paragraph that says what the page is on its own: one of 200 characters or fewer shows whole, a longer one ends after a sentence (a full stop and a space, so keep "e.g." out of a long one). A Page that opens with a Panel or a heading has no description, except that `/` may start with its headline. While `/` can't show the Page it has no description either, only the site's name. A preview or search result that was already fetched keeps the old words for a while, also after you unpublish. The picture is the same for every page: `edge/workers/overture/public/connect/assets/preview.png`, drawn by `scripts/preview.ts` there, whose first lines say how to draw it again.

`overture.page-heads` on staging and `production.page-heads` on production check these tags and the picture on `/`, `/chat` and the legal pages after each deploy.

**Each environment's drafts use its own address.** Write staging's with `https://<staging's host>`, and production's with production's. With the other one's address a link names no place of this site, so it has no button and there is no door.

### The plain page

The words are the Owner's, so they aren't kept here. Use only what your public profile already says. The last link is the way back to `/` that isn't through the chat, so it stays.

```json
{
  "slug": "about",
  "title": "About me",
  "published": "<now, as 2026-01-01T10:00:00Z>",
  "updated": "<the same>",
  "revision": 1,
  "blocks": [
    { "kind": "text", "text": "<your work and background, in a few short paragraphs>\n\n[Read the source](<the source's address>) [Back to the home page](<this site's address>/)" }
  ]
}
```

### The home page

```json
{
  "slug": "home",
  "title": "<the site's name>",
  "published": "<now, as 2026-01-01T10:00:00Z>",
  "updated": "<the same>",
  "revision": 1,
  "blocks": [
    { "kind": "text", "text": "## Look around, or ask AI.\n\nI'm Stephen. I build things. Lately with AI doing a lot of the boring stuff.\n\n## Ask about my work\n\nWhat have I built? What am I good at? An AI answers from what I've published. Nothing to install, no account.\n\n[Ask AI](<this site's address>/chat)\n\n## Bring your own AI\n\nAlready use Claude or another AI app? Connect it, and ask from there.\n\n[Connect your app](<this site's address>/#connect)\n\n## Just read\n\nMy work and background on one plain page. No AI needed.\n\n[Read about my work](<this site's address>/pages/about)\n\n## You're looking at the work\n\nThis site runs on Polyphony, a server I built so AI can look up what I've published and nothing I haven't. The source is public." },
    { "kind": "panel", "panel": "site.numbers", "args": {} },
    { "kind": "text", "text": "[Read the source](<the source's address>) [How it was built](<the source's address>#we-launched)\n\n## Four principles I build by\n\n1. Build things that leave power with people.\n2. Treat the machines you work with decently.\n3. Keep a human on anything irreversible.\n4. Tell the truth in your logs." },
    { "kind": "panel", "panel": "site.mcp_url", "args": {} }
  ]
}
```

On staging, add `{ "kind": "panel", "panel": "tonic.profile", "args": {} }` as the last Block, so that the live check always has a Panel to look for. Staging's home Page keeps a Motif's Panel in every later version too: the live check `overture.home-page` runs after every staging deploy, and it fails and holds the deploy back from production without such a Panel, with the Page unpublished, or while Lockdown is on or Fugue is Disabled on staging.

### The check that every door leads somewhere

After each deploy, `overture.home-doors` on staging and `production.home-doors` on production ask for every link on `/` that stays on the site. Each must answer 200, and `/#connect` must find its place on the page. A page that answers 503 is asked again for up to a minute; a 404 fails at once. The result says how many doors were seen, or that the site is paused. The log is public, so a failure names only the start of an address, as `/pages/...`.

On staging and on production the check fails while no home Page shows, after asking for a minute. While the site is paused it passes and says so. With Fugue Disabled no Page shows either, so the check fails, after the deploy itself is done. If you Disabled Fugue on purpose, what that means depends on where:

- **On production** the release is live, and there is nothing to fix or run again.
- **On staging** the new version is live there, but the failed check holds the release back from production. Turn Fugue on again, then re-run the failed `staging-live` job.

## How a Page's text looks

Overture decides from a Block's shape alone, the same on every Page. In the Markdown twin, and for a screen reader, each stays the paragraph or list it is.

| You write | It shows as |
| --- | --- |
| text before the first `##` | the introduction; its first paragraph stands where the description was |
| a `##` heading as the very first thing on the home Page | the headline: the page's one top heading, large, with the site's name small above it. What follows it is the introduction. On any other Page it is a new section |
| a `##` heading | a new section |
| two or more sections in a row, each of exactly one paragraph and then one button | doors: boxes side by side on a wide screen, one under the other on a narrow one, with only the first button filled |
| a paragraph with nothing but links to places the site config names | buttons |
| a list whose every item is one code span | cards with Copy |
| a numbered list of two or more short, plain items (80 characters at most) | a numbered grid |
| a Panel | a part of its own, under the heading its kind gives it; `site.numbers` joins the section before it |

**About doors:**

- A section with a second paragraph, a list or two buttons is no door, and it ends the run. So does a Panel, and so does `site.numbers` right after the last door, which joins that door's section.
- One such section alone stays an ordinary section.
- Two neighbours can take the shape by accident. One more sentence as a paragraph of its own, in either, undoes it.
- A button shows only for a place the site config names, so a door to anywhere else is a plain section with the address's host in words.

A Panel that has nothing to show leaves no gap and no trace.

Cadence reads only so many Panels for one page view (`MAX_PAGE_READS`). On a Page with more, the ones past that number show their saved copies, marked "as of", without their Motif being asked first. They are read after the page has gone out, so the next visit has them. The first home Page is far below it.

## Take words back

- **A new version:** draft and publish again with a higher `revision`.
- **All of the home page:** `fugue.unpublish_page`. `/` then has none of your words, and offers no plain way to read, only the chat and the address for an AI app; `/pages/home` is a 404. That is also so after a second or later version: no earlier version comes back by itself. If older words were good, publish those again instead. The next deploy's live checks then fail, on staging `overture.home-page` and `overture.home-doors`, on production `production.home-doors`, so publish a home Page there again before it.
- **The plain page:** first publish `/` without the door to it, then unpublish it. The other way round, the door leads to a 404 and the live check fails.
- **How soon.** Saved copies are used for up to a minute without asking Fugue. After that Fugue's "no" removes them. Only if Fugue then fails can a saved copy show for longer, marked "as of", for up to a day (D-384, D-452). To stop every word at once, use Lockdown or Disable Fugue: no copy shows under either.

### Take something down in a hurry

`fugue.unpublish_page` and `fugue.unpublish_post` ask you first too, so they need an app that shows the box. If yours doesn't, or the box doesn't come:

1. **Use another app** that shows it, with your Owner sign-in. Claude Code in a terminal is one.
2. **Or Disable Fugue** from a terminal ([switch one Motif off](motif-switch.md)): no question, no app, no deploy. Every Post and Page stops showing, and `/` keeps only Overture's own parts, with none of your words. Take the one thing down after you switch Fugue on again; it shows until you have.
3. **Or use [Lockdown](lockdown.md)** if a token may be loose, or if something was published that you never said yes to. That means a connected app answered for you: after Lockdown, revoke that app's connection before you clear it.

## Undo a release

Revert on `main`, newest first: a pull request that later ones build on goes after them. **PR 7 goes first of all.** Without it, whatever takes the Page away leaves `/` with none of your words.

| Reverted | What `/` shows |
| --- | --- |
| PR 7 | the Page, as before. The words from `POLYPHONY_OVERTURE_SITE` are behind it again, for when it can't show |
| PR 5 | the words from `POLYPHONY_OVERTURE_SITE`; `/pages/` is closed |
| PR 4 | the Page; if Fugue is down, a data centre that has no saved copy shows the config's words |
| PR 3b | the Page; its Panels show their stale copies first again |
| PR 3a (3b and 4 go with it) | the words from `POLYPHONY_OVERTURE_SITE` |
| PR 2b | the Page without the numbers |
| PR 2a | the Page. If PR 2b goes too, first publish the Page without `site.numbers`, or Fugue refuses it whole |

**Before you revert PR 7,** see that `POLYPHONY_OVERTURE_SITE` still has `description` and `examples`, in staging and in production. The version it goes back to can't do without them: its deploy refuses to start and names what is missing, and nothing changes. So leave both in the variable, and `showcase` too, until FU-869 is done. The deploy ignores them until then, and says so in one line (`deploy: note: ...`). If they are gone, set them again first (`bootstrap.md`), in both environments, and copy production's to `production-plan`.

The three rows that name `POLYPHONY_OVERTURE_SITE` or the config hold only once PR 7 is reverted too. PR 7 can come back later like any other change: the check above then asks again whether `/` comes from the Page.

FU-852's pull request goes after PR 5, never before it: `/pages*` must not be open without a limit of its own.

**Before PR 5 or PR 3a is reverted, or in the same pull request, both live checks of the home page go:** OVT-0017's PR 4 and PR 3 (`overture.home-doors`, `production.home-doors`), and OVT-0011's PR 6 (`overture.home-page`). Without PR 5 or PR 3a, `/` names no source, so the checks fail on staging, and a failed staging keeps the revert from production.

OVT-0017 has its own pull requests. Apart from that rule, they can go before or after those above:

| Reverted | What `/` shows |
| --- | --- |
| OVT-0017 PR 4 | the Page as it was; on production the check passes without a home Page |
| OVT-0017 PR 3 | the Page as it was; nothing checks its links after a deploy |
| OVT-0017 PR 2 | the Page with its doors as ordinary sections, one under the other, and its headline as the first of them; the site's name is the top heading again |

## If something is wrong

- `/` shows none of your words though a Page is published: read `polyphony-home-source`. `none` means that nothing of the Page could show for that request. Overture's log gives the outcome and the reason, and never a word of the Page. A gateway that was asleep does this once; ask again.
- **Counting the reasons (D-395):** a reason may end in `:page_late`, for example `lockdown_unknown:page_late`. The Page then came so late that its Panels had no fair time to answer. Take the part before `:page_late` as the reason, and count the late ones as a group of their own as well.
- "Some parts of this page may be missing right now." on `/` with your words: Overture couldn't learn from Cadence which Panels may show (D-395). Without your words: the Page itself couldn't be read, or may not be shown. The log's reason says which.
- "As of": Fugue or another Motif failed or was late, and this is the last good answer.
- Many `limited` lines with `page_limit` in Cadence's log: `POLYPHONY_CADENCE_PAGE_LIMIT` is too low for the visitors, or somebody is flooding the site.
