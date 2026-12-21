---
id: FU-829
picked_up_by: "Its own fix PR parks the model; a later fix brings it back"
status: "open"
---

OVT-0007 (2026-12-20): on real staging, Nemotron 3 Super (`@cf/nvidia/nemotron-3-120b-a12b`) ended every chat turn with an SSE error event: deploy runs 50675919838 and 50683215609 ("no tool event, no text"), then 50686545881 named the code, `failed`. `failed` means either `env.AI.run` threw for it or it answered with no text and no Tool call (`decide` in `loop.ts`); GLM 4.7 Flash and Qwen 3.8 27B answer the same question. Unverified guesses: it ignores `chat_template_kwargs.enable_thinking: false` and spends the whole `max_completion_tokens` thinking (content empty), or Workers AI answers it in another shape (`answerOf` reads `choices[0].message.content` and `response`).

Its own fix PR parks it: `PARKED_MODELS` keeps its entry, it is no longer shown or callable, and Overture accepts and ignores its cap in CHAT, so no config change is needed either way. To bring it back: read the Overture Worker's error for a Nemotron turn (the Cloudflare dashboard's Workers logs, or the Workers AI playground with the same request), fix the call or the answer reading with a unit test from a real response, move the entry back into `CHAT_MODELS`, and see `overture.chat-tool-question` pass with it on staging. Done when it answers there, or when it is removed for good.
