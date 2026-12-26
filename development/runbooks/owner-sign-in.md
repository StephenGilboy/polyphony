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

Repertoire is on staging and, since REP-0010, on production. Its Public scopes are `repertoire:read` (read published Lessons) and `repertoire:join` (redeem an Invite, D-352); its Private ones are `repertoire:curate` (the Owner's curation Tools: `repertoire.proposals`, `.proposal`, `.import`, `.approve`, `.decline`, `.withdraw`, `.audience_set`), `repertoire:propose` and `repertoire:shelf` (D-345; their Tools come with REP-0004 and REP-0009). For the curation Tools on production, add `repertoire:read`, `repertoire:join` and `repertoire:curate` to the list on that server's entry. On staging, pin, as the list above plus Repertoire's:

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

## When no Sign-in email arrives

The sign-in page answers the same whether or not a link was sent, so it never says whether an address is known or limited (D-268, D-331). No email arrives when:

- your address has had the configured number of links in the configured window (`per_email` in `POLYPHONY_FERMATA_SIGN_IN_LIMITS`);
- your network has asked too often within the configured period (`per_network`);
- this browser already has an unused Sign-in link for the Owner's address that hasn't expired (the `sign_in_link` lifetime in `POLYPHONY_FERMATA_LIFETIMES`). Use that link, or wait for it to expire (D-331).

Asking again resends nothing in any of these cases. Wait, then ask once.

## Each environment keeps its own Profile

Tonic signs and stores the Profile per environment (D-351): what you publish on staging never reaches production. After Tonic is released to production, sign in there the same way, then draft and publish the Profile again with `tonic.draft_profile` and `tonic.publish_profile` (`replaces` is `null` for the first one).
