# Runbook: signing in as the Owner from an MCP client

How you, the Owner, get a Grant that carries your Private scopes (D-34, D-195), for example `tonic:write` to edit the Profile through Tonic's Owner Tools (D-351). The steps are written for Claude Code on staging; production works the same way once Fermata and Cadence are released there (CAD-0005), against production's own server entry.

## Before you start

- **Staging only:** the server entry carries your Access headers (`development/scripts/infra/access-token.sh owner`, see [staging behind Access](staging-access.md)).
- **Your authenticator** holds the environment's Owner TOTP secret. A Grant with a Private scope is held until you type a code from it (D-34, FER-0007).

## Ask for the Private scopes by name

A client that discovers scopes by itself asks only for the Public scope set: Cadence's metadata (`scopes_supported` at `/.well-known/oauth-protected-resource/mcp`) lists Public scopes only, and Fermata grants a Private scope only when the request names it (D-195). Until your Grant holds a Private scope, Cadence lists none of the Tools that need it, so they don't show at all.

In Claude Code, pin the scopes on the server's entry in `~/.claude.json`: every Public scope the metadata lists, so you keep the Tools you have, plus the Private ones you want. For example, for Tonic's Owner Tools on staging today:

```json
"oauth": { "scopes": "antiphon:send arpeggio:read cadence:read echo:read fugue:read fugue:respond tonic:read tonic:write" }
```

When a new Motif adds a Public scope, add it here too; a pinned list asks for nothing else.

### Cadence's own Scopes (CAD-0008)

`cadence.motifs` shows which Motifs are up. `cadence:read` (Public) lists the Motifs your Grant can see, with their state and when it last changed. `cadence:read_private` (Private) lists every Motif, with the reason, the manifest digest and recent changes. It only reads: no Tool switches a Motif off or on. Add both to the list on each server's entry, then reconnect as below. Until then your other Tools keep working and `cadence.motifs` isn't listed.

### Repertoire's Scopes (REP-0007, REP-0010)

Repertoire is on staging and, since REP-0010, on production. Its Public scopes are `repertoire:read` (read published Lessons) and `repertoire:join` (redeem an Invite, D-352); its Private ones are `repertoire:curate` (the Owner's curation Tools: `repertoire.proposals`, `.proposal`, `.import`, `.approve`, `.decline`, `.withdraw`, `.audience_set`), `repertoire:propose` (your agents': `repertoire.propose` hands one Lesson in, and `repertoire.my_proposals` lists what became of what they handed in; see [below](#lessons-your-agents-hand-in-rep-0004)) and `repertoire:shelf` (D-345; its Tools come with REP-0022). For the curation Tools on production, add `repertoire:read`, `repertoire:join` and `repertoire:curate` to the list on that server's entry. On staging, pin, as the list above plus Repertoire's:

```json
"oauth": { "scopes": "antiphon:send arpeggio:read cadence:read echo:read fugue:read fugue:respond repertoire:join repertoire:read repertoire:curate tonic:read tonic:write" }
```

Use Claude Code for Repertoire's Owner Tools: `repertoire.approve` and widening with `repertoire.audience_set` ask you to confirm the exact text in the client's own form (MCP elicitation). Claude Code shows only the form's first three lines, so read the whole text first, in the answer of `repertoire.proposal` (or `repertoire.read` before widening). Don't use claude.ai for them. Its documentation says that it now shows such forms in some chats, but nobody has tried that with Polyphony, and the connector there is one your agents share, which must never hold `repertoire:curate`. A Grant holds only the Scopes live when it was made (D-379), so follow the next section after Repertoire reaches the environment.

## "Will any of your agents use this app?"

On the consent page Fermata asks you this, once an authenticator is set up and Tonic, Fugue and Repertoire are all live there (FER-0017, D-449, D-461). No answer is selected, and Approve without one only shows the question again.

- **Answer "Yes, even if I use it too" for every app an agent uses**, also when you use it yourself: a chat app's connector that your cloud agents share, or Claude Code. The app can then read your public profile, your blog and your Lessons, keep notes and propose Lessons, whatever it asked for, after a code. It can't publish. Its Scopes are `fugue:read`, `repertoire:propose`, `repertoire:read`, `repertoire:shelf` and `tonic:read`.
- **Answer "No, only me" for an app that only you use.** It gets everything it asked for, and so does anything that uses the app.
- **Claude Code, for a sitting of your own** that needs another Private Scope, such as curating Lessons or editing your Profile: answer "No, only me". Let no agent work on its own with that sign-in, and when you are done, revoke the connection on the Grants page (`/oauth/grants`) and sign in again with "Yes".
- **A yes when you meant no fails safely:** your own Tools are missing. Sign in again and give the other answer.

You aren't asked when the app asked for exactly those five Scopes: both answers would be the same.

After you sign in, open the Grants page. A connection for your agents says "For your agents: can't publish". Revoke an older, wider connection of the same app, because it works until it ends or you revoke it. If an app that agents use asks you to sign in again, answer yes again: it may be asking because an agent tried a Tool it doesn't have.

### When a Motif your agents read is held back

Your agents' connection needs Tonic, Fugue and Repertoire all live. If a release holds back or rolls back one of them, the whole connection is refused and ends at its next refresh, Lessons included (D-379, D-461). Once all three are live again, connect the agents again and answer yes.

### When the agents' Scopes change

Changing the set is a decision, and an agents' connection means exactly today's set. The release that changes it needs you to:

1. Wait until the deploy is done and ten minutes have passed, so that no older request still waits for a code.
2. On the Grants page, revoke every connection whose Scopes include `repertoire:propose` but not `repertoire:curate`.
3. Connect the agents again and answer yes.

Until you do, an older connection never gains the new Scopes, and may read only Lessons, so to you it looks like missing Tools. It still holds every Scope it was given until you revoke it or it ends.

If a Scope is taken out because it is unsafe, revoke those connections before the deploy as well.

### When the page says to try again later

If that lasts, Fermata may be unable to read your authenticator. Its log then has `owner_totp_unavailable`. A short database fault passes by itself, and your Sign-in link still works. If `OWNER_TOTP_KEY` was lost or replaced, it lasts until the reset in [secret rotation](secret-rotation.md).

## Lessons your agents hand in (REP-0004)

An agent on a connection you answered "Yes" for can put a Lesson in your queue with `repertoire.propose`. It publishes nothing, and nobody can approve what an agent handed in until a page of ours shows you the whole text and a current live report exists (D-465). `repertoire.approve` answers `handed_in_by_agent` for one. You can read and turn down such Proposals at any time.

### Reading Proposals

- **Read them in a session with nothing else in it.** `repertoire.proposal` gives the whole text to the model in your session, and that text may be written to steer it. Start a new Claude Code session in an empty folder, with this one server connected (`/mcp` lists what is) and your own `repertoire:curate` sign-in. Do no other work there, and close it when you are done.
- `repertoire.proposals` lists the open ones and shows no words of any. Its `from` says "your agents" or "your own import". Give it `first_day` (a UTC day, YYYY-MM-DD) to see only those from that day on.
- `repertoire.decline` turns one down by its reference, and you needn't read it first. `not_shareable` also deletes its text; [what still holds a copy](repertoire-restore.md#what-still-holds-a-text-turned-down-as-not_shareable).

### Don't import an agent's text

To publish a Lesson before then, write it yourself. An import with the title or the "What we learned" of an agent's Proposal is refused, but a copy with one word changed in each of the two gets through, counts as yours, and can be made public from a form that shows its title and none of its text.

So **"Close to an agent's" on an approval form's first line is a reason to stop.** It means that the import resembles a Proposal your agents handed in, open or turned down. Cancel the form. Read the whole import in `repertoire.proposal`, and approve it only if you wrote it or asked for exactly that text. If you did neither, turn it down.

No warning doesn't mean that a text is yours. A heavier rewording gets none. Neither does a copy of an older one, since only the newest that your agents handed in are compared for closeness, nor any copy of one turned down as `not_shareable`, because its text is gone. Read every import in full before you approve it.

### A private project's codename

The safety checks can't know a codename. Add it to the private terms before an agent works on that project:

1. Open the Library config file you last stored for that environment, by hand and never in an agent session, and add the name to `private_terms`. A term matches whole words, in any letter case and with any spaces or marks between them. Add a second term for each other form in use: written as one word, a plural, an abbreviation. Prefer whole names to short, common words.
2. Owner: check the file, then store it, for `production` here:

   ```sh
   development/scripts/deploy/repertoire-config-set.sh production <file> --check
   development/scripts/deploy/repertoire-config-set.sh production <file>
   ```

3. It takes effect with that environment's next deploy: on production, the next release you approve. Until then, let no agent hand in a Lesson from that project.

It isn't applied to what is already stored: look through the open Proposals from that project, and turn down as `not_shareable` each one that holds the name.

### If a connection may be in the wrong hands

Signs are Proposals from "your agents" that no agent of yours knows of, agents who hear that the day's Proposals or the queue are used up when they handed in little, or agents who hear that too many of the day's Proposals held a private term. The last is what guessing at your private terms looks like.

1. On the Grants page (`/oauth/grants`), revoke the connection. That stops it at the next call. If you don't know which one it is, go by the Scopes that the page lists under "Can use": revoke every connection with `repertoire:propose`. Don't go by the mark "For your agents: can't publish". An agents' connection from before the set of Scopes last changed can hand Lessons in and has no mark, and so can one of your own that asked for the Scope. If a token of your own may be loose too, start with [a leaked token](incidents/leaked-grant-or-owner-token.md) instead.
2. Wait a minute, so that a call already running has ended.
3. In a session of your own, call `repertoire.proposals` with `first_day` set to the first day it could have been misused, and follow `next` until there is none. Look for the ones from "your agents" that no agent of yours knows of. Each one's `client` is the id of the connection it came through, which the Grants page doesn't show. So once you know one that isn't yours, suspect every other with the same `client`. All your projects can share one connection, so some of those may still be your agents' own: ask before you turn those down.
4. Turn down each one that isn't your agents' as `not_a_lesson`, without opening it. Use `not_shareable` only for one that holds something private: that deletes its text, and an import can then no longer be compared with it.
5. Connect your agents again and answer "Yes". What was handed in still counts toward that day's limits, so your agents may have to wait until the next day (UTC).

Nothing such a connection handed in was published. It could read your Lessons, "Only me" ones included, for as long as it worked.

### When `repertoire.my_proposals` doesn't answer

It answers with everything it should list, or not at all. One stored Proposal whose text was changed outside Repertoire closes the whole list, for every connection, until it is repaired or newer ones push it off the page. The agent sees only that the Tool failed; Repertoire's log line for `repertoire.my_proposals` has the outcome `unavailable` and a reason. More can stop with it:

- **If that Proposal is still open,** your own `repertoire.proposals` doesn't answer for the page it is on either, and `repertoire.decline` can't turn it down.
- **If its text is damaged so far that it isn't JSON any more,** `repertoire.import` fails too, and so does `repertoire.propose` for the connection that handed it in.
- Otherwise handing in goes on, and agents only lose sight of what became of their Lessons.

Don't edit the row by hand. Ask an agent to find the cause from the log, and go back to a time before the change if there was one ([restoring Repertoire](repertoire-restore.md)).

## Reconnecting when a new Scope goes live

Signing in again is not enough by itself. Claude Code asks for exactly the pinned `oauth.scopes`, so a sign-in with the old list gets a Grant without the new Scopes, and no error says so (seen on staging, 2026-12-22: the first sign-in asked for no Repertoire Scope until the list held them). In this order:

1. Add the new Scopes to `oauth.scopes` on that server's entry in `~/.claude.json`, Public and Private. Edit the entry in place. If you remove the server and add it again, the pinned list goes with it, so pin the whole list again before you sign in.
2. Sign in once, then start a new session (below).
3. On the consent page, before you approve, check that every new Scope is listed under "No, only me", or on the page itself when there is no question. If one is missing, stop and go back to step 1.

A step anywhere that says "reconnect" means these three.

## Sign in once, then start a new session

1. In a terminal, run `claude mcp login polyphony-staging` once. Use the Sign-in link from the email in the same browser that asked for it (D-266), answer the question about agents (above), approve, and type the authenticator code. The consent page lists every scope, Private ones included.
2. Start a new Claude Code session. A session that was already open keeps the tool list it had, so the new Tools appear only in a new one.

Prefer the terminal command to "Re-authenticate" in `/mcp`: on the Owner's first try (2026-12-14), "Re-authenticate" dropped the working sign-in before the new one finished.

## Your own pages in the browser (FER-0013)

On staging only for now: production keeps the switch `OWNER_PAGES` off, and `/oauth/confirm` there answers as any page that doesn't exist. No page uses this yet either.

- **Signing in.** Open the Grants page (`/oauth/grants`), use the link from the email, then type a code. That also signs this browser in to your own pages, for at most 12 hours and at most one hour without use. Closing the browser ends it too. It is no connection: no app can use it, and `/mcp` refuses it.
- **Confirming.** Before anything is published from your own pages, a page says in fixed words what is about to happen and asks for a fresh code. It waits ten minutes. Read the counts on it: if they aren't what you chose, close the page and nothing happens.
- **Where to type a code.** Until FER-0019 is built, type one only on the Grants page, the page an app's sign-in shows, and `/oauth/confirm`. No other page on this site asks for one, and one that does isn't ours.
- **Signing out.** "Sign out" on the Grants page ends both sign-ins in that browser: the one to the Grants page and the one to your own pages. A new authenticator, set up on the Grants page, ends both in every other browser and keeps the one you set it up in. Lockdown ends the sign-ins to your own pages in every browser, yours too, but **not** those to the Grants page.
- **If wrong codes were mailed about "your own pages"** and they weren't yours, someone has a browser that is signed in as you. Turn Lockdown on from the terminal ([Lockdown](lockdown.md)), since the Grants page takes no code while the codes are locked. It ends every sign-in to your own pages for good. That browser may still be signed in to the Grants page, so set up a new authenticator there from a browser of yours, once the hour's lock ends.

## When no Sign-in email arrives

The sign-in page answers the same whether or not a link was sent, so it never says whether an address is known or limited (D-268, D-331). No email arrives when:

- your address has had the configured number of links in the configured window (`per_email` in `POLYPHONY_FERMATA_SIGN_IN_LIMITS`);
- your network has asked too often within the configured period (`per_network`);
- this browser already has an unused Sign-in link for the Owner's address that hasn't expired (the `sign_in_link` lifetime in `POLYPHONY_FERMATA_LIFETIMES`). Use that link, or wait for it to expire (D-331).

Asking again resends nothing in any of these cases. Wait, then ask once.

## When the code for a new authenticator doesn't arrive

Setting up a new authenticator on the connections page (`/oauth/grants`) takes an Owner code and then a code mailed to you (FER-0019, D-441). Do it in a new private window, with `/oauth/grants` typed by hand and no other page of the site open in it.

**Until you type the mailed code, nothing has changed.** Your authenticator and your backup codes still work, and so does every connected app. Only the one code you entered to ask is used up. If no mail comes:

1. Look in your spam folder. The subject starts "Your code for a new authenticator".
2. Start again under "Authenticator" with a new code. The newest mail's code is the only one that works. If you ask with backup codes, each try uses one up, so use your authenticator if you have it.
3. If the page says the email couldn't be sent, or mail stays down, wait if you can. While mail is down you can't sign in to the connections page anew either, because that takes a Sign-in link. Apps that are already connected go on working, and Lockdown works [from the terminal](lockdown.md#from-the-terminal).
4. If you can't wait, because your authenticator is lost or no longer yours alone, use the bootstrap reset: `--rotate owner-totp` for production, `owner-totp-staging` for staging ([steps](bootstrap.md#the-owners-authenticator-re-enrol-first-reset-last-fer-0012-d-374)). It needs no email, no authenticator and no backup code. It needs your GitHub and Cloudflare accounts, and your approval of production's deploy.

Five wrong tries, ten minutes, Lockdown, signing out or a bootstrap reset also end a request. The page then says that the code can't be used any more: start again.

## Each environment keeps its own Profile

Tonic signs and stores the Profile per environment (D-351): what you publish on staging never reaches production. After Tonic is released to production, sign in there the same way, then draft and publish the Profile again with `tonic.draft_profile` and `tonic.publish_profile` (`replaces` is `null` for the first one).
