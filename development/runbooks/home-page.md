# The home page from a Fugue Page

The words of `/` come from a Fugue Page that holds the Slot `home` (OVT-0011, D-383, D-402). Your agent writes it with Fugue's Owner Tools, and changing it needs no deploy. The site's name, the connect steps, the chat link, "Elsewhere" and the legal links stay Overture's own. The Page's title is the browser's title, followed by the site's name unless the two are the same. While no Page holds the Slot, or none can be read, `/` shows the words from `POLYPHONY_OVERTURE_SITE`, as it always has.

## Turn composed pages on

**`PAGES` is the switch, not the `/pages*` route.** It is `on` in staging and production in Overture's `wrangler.jsonc` (D-452). Without it Overture answers `/pages/<slug>` with a 404, whatever is routed to it. With it, every published Page there is public. So before the first production run that carries it, look at what `fugue.pages` lists on production (FU-859 holds that run until it is done).

There is nothing to set for it: the pages' times are constants in Overture's code. The limit on page reads, `POLYPHONY_CADENCE_PAGE_LIMIT`, is a private setting (`deploy.md`).

What a visitor sees from the first deploy with it on, on staging and on production, before any home Page is published:

- `/pages/<slug>` answers for every published Page.
- `/` and `/index.md` ask Cadence on every visit, where they asked nothing before. The words stay those of `POLYPHONY_OVERTURE_SITE`:

  | Cadence | `/` |
  | --- | --- |
  | answers | the same page as before |
  | is slow, for example a gateway that was asleep | the same page, up to 2.5 seconds later |
  | says nothing in 2.5 seconds | the same words after 2.5 seconds, with "Some parts of this page may be missing right now."; a browser doesn't keep it |
  | fails | the same words and that line, at once |
  | says Lockdown is on | the same words, marked as paused |

## Write the first home Page

Do this on staging first. Your agent needs your Owner sign-in (`owner-sign-in.md`).

1. Ask `fugue.pages` for the Page index's `generation` (0 if no Page was ever published).
2. Store the draft with `fugue.draft_page`. This is the Page; copy the words in angle brackets from today's `/index.md`, unchanged:

   ```json
   {
     "slug": "home",
     "title": "<the site's name>",
     "published": "<now, as 2026-01-01T10:00:00Z>",
     "updated": "<the same>",
     "revision": 1,
     "blocks": [
       { "kind": "text", "text": "<today's description>\n\n## Four principles\n\n1. Build things that leave power with people.\n2. Treat the machines you work with decently.\n3. Keep a human on anything irreversible.\n4. Tell the truth in your logs.\n\n## Built here: Polyphony\n\n<today's text>" },
       { "kind": "panel", "panel": "site.numbers", "args": {} },
       { "kind": "text", "text": "[<today's first link>](<its address>) [<today's second link>](<its address>)\n\n## Then ask\n\n- `<today's first question>`\n- `<today's second question>`" }
     ]
   }
   ```

   On staging, add `{ "kind": "panel", "panel": "tonic.profile", "args": {} }` as the last Block, so that the live check always has a Panel to look for. Staging's home Page keeps a Motif's Panel in every later version too: the live check `overture.home-page` runs after every staging deploy, and it fails and holds the deploy back from production without such a Panel, with the Page unpublished, or while Lockdown is on or Fugue is Disabled on staging.

   A refused draft lists each finding and stores nothing. The likely one is `vague_link_text`: a link must say where it goes, so "Read more" or "here" is refused.
3. Read it back with `fugue.show_page_draft` and `"slot": "home"`. It says which version it is and which Slot would move.
4. Publish with `fugue.publish_page`: the slug, that version, `replaces` (the generation from step 1) and `"slot": "home"`.
5. Open `/` on a wide screen and on a phone, and `/index.md`. `/` now answers with the header `polyphony-home-source: page`.

**Production is the same, with one more rule:** nobody publishes the home Page there before you have read staging's and said yes. A visitor sees it at once.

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
- **All of it:** `fugue.unpublish_page`. `/` goes back to the words from `POLYPHONY_OVERTURE_SITE`, and `/pages/home` is a 404.
- **How soon.** Saved copies are used for up to a minute without asking Fugue. After that Fugue's "no" removes them. Only if Fugue then fails can a saved copy show for longer, marked "as of", for up to a day (D-384, D-452). To stop every word at once, use Lockdown or Disable Fugue: no copy shows under either.

## Undo a release

Revert on `main`, newest first: a pull request that later ones build on goes after them.

| Reverted | What `/` shows |
| --- | --- |
| PR 5 | the words from `POLYPHONY_OVERTURE_SITE`; `/pages/` is closed |
| PR 4 | the Page; if Fugue is down, a data centre that has no saved copy shows the config's words |
| PR 3b | the Page; its Panels show their stale copies first again |
| PR 3a (3b and 4 go with it) | the words from `POLYPHONY_OVERTURE_SITE` |
| PR 2b | the Page without the numbers |
| PR 2a | the Page. If PR 2b goes too, first publish the Page without `site.numbers`, or Fugue refuses it whole |

FU-852's pull request goes after PR 5, never before it: `/pages*` must not be open without a limit of its own.

OVT-0017 has its own pull requests. They can go before or after those above:

| Reverted | What `/` shows |
| --- | --- |
| OVT-0017 PR 2 | the Page with its doors as ordinary sections, one under the other, and its headline as the first of them; the site's name is the top heading again |

## If something is wrong

- `/` shows the config's words though a Page is published: read `polyphony-home-source`. `config` means that nothing of the Page could show for that request. Overture's log gives the outcome and the reason, and never a word of the Page. A gateway that was asleep does this once; ask again.
- **Counting the reasons (D-395):** a reason may end in `:page_late`, for example `lockdown_unknown:page_late`. The Page then came so late that its Panels had no fair time to answer. Take the part before `:page_late` as the reason, and count the late ones as a group of their own as well.
- "Some parts of this page may be missing right now.": Overture couldn't learn from Cadence what is switched off (D-395).
- "As of": Fugue or another Motif failed or was late, and this is the last good answer.
- Many `limited` lines with `page_limit` in Cadence's log: `POLYPHONY_CADENCE_PAGE_LIMIT` is too low for the visitors, or somebody is flooding the site.
