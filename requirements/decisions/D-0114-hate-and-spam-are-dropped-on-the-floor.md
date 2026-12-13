---
group: "2026-12-07 Fugue"
---

### D-114 Hate and spam are dropped on the floor; constructive answers are collected; unsure ones are held [DECIDED 2026-12-07 by Stephen (drop hate and spam silently, collect constructive feedback); mechanics PROPOSED; applies D-93's pattern, D-13, D-29, D-38]
- After a Response is stored, a Queue consumer asks two Workers AI models, neither with Tools, bindings or outbound reach: a safety classifier (Llama Guard on Workers AI, `@cf/meta/llama-guard-3-8b` or its successor) for hate, harassment, threats and other unsafe categories; and one model in JSON mode with a closed schema for spam, off-topic, a constructiveness judgement and a one-line summary. Their output is data.
- **`fugue-core` decides the Disposition**, a pure function of both outputs and facts the models can't change (muted sender, chat or verified, recent drop count, flood mode):
  - **Dropped**: the safety model flags a hate, harassment or threat category, or the sorter flags spam, with high confidence. The text and display name are deleted at once; Fugue keeps only a count per Post and day, and a keyed hash of the normalised text for duplicate detection, for a short window. The sender gets the same acknowledgement as everyone else, in the same timing class, and `fugue.my_responses` shows it as received.
  - **Held**: anything in between, any model error, schema miss or refusal, and everything once the daily moderation cap is reached. Stephen decides.
  - **Collected**: clearly constructive and clearly safe.
- **Disagreement is not hate.** The sorter's schema asks for constructiveness, not agreement, and the policy treats civil criticism, corrections and blunt disagreement as constructive. Only the safety model's categories and spam can drop. An evaluation set in the repo (synthetic, with hand labels) holds harsh-but-fair criticism that must never be dropped and polite spam that must never be collected; its results are published like Arpeggio's (D-74), and a release that drops any of its must-keep cases fails.
- A sender (for chat and web visitors, a chat session, never the shared chat Subject) whose Responses are dropped more than a threshold in a window is **muted**: their Responses are accepted with the same answer and dropped without a model call, which also saves spend. Stephen can unmute.
- Prompt injection is assumed to succeed (D-38): the most a Response can do to the models is change its own Disposition between Held and Collected, or its own summary, and neither makes anything public (D-115).
*Why:* "dropped on the floor" means the sender learns nothing and Stephen never sees it; holding the uncertain middle means a model error costs a click, not a lost critic.
*Alternatives:* one model for everything (a single point of failure for both safety and quality); keyword lists (brittle; the fallback is Held, not a list); keeping dropped text for review (Stephen asked for it to be dropped; held covers the uncertain cases instead).
