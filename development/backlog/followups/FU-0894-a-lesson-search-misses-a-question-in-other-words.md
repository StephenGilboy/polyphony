---
id: FU-894
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`repertoire.search` finds a Lesson only when every word of the search is in it, in exactly that form, and refuses more than eight words. The people and models that search ask in their own words, so a Lesson that answers the question is missed.

Seen on production on 2026-12-23: the public chat (GLM 4.7 Flash) was asked "What has Stephen learned about signing in again after a server adds a permission?", showed that it searched the lessons, and answered "I don't know". `L-gjks0x6agw` answers it, is Public, and is in the public full-text table. Run against that table, "signing in again server adds permission" finds it, but adding "after", or using "added" for "adds", finds nothing. "Stephen", "learned" and "login" aren't in it either. The question as asked has 14 words and would be refused. The words the model used are logged nowhere, on purpose, so this is the likely cause and not a proven one: Repertoire's log line for that call says whether it was refused, found nothing or found the Lesson.

The fix: when no Lesson has every word, search again for any of them, without the commonest words (`duplicate_words` already has that list), best match first, with the same Audience filter and the same page of eight. Take the first eight words that are left instead of refusing a longer question. Say so in the Tool's description. The core builds both match strings, so the words still never reach SQL as syntax. Word endings ("added", "adds") are a second step: a stemming tokenizer needs a migration that rebuilds both tables.

Done when a test asks that question in those words and finds the Lesson, a hidden Lesson still changes nothing in a Visitor's answer, and the chat answers it on production.
