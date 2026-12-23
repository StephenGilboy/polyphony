---
id: FU-913
picked_up_by: "The first Overture story after Google supports it (planned for early 2027)"
status: "open"
---

FU-909: `/robots.txt` doesn't name `Google-Extended`, because that token turns off Gemini's answers from the site as well as training, and D-119 allows answers. Google says it will support a training-only signal, `user-agent: __usage_ai-training`, in early 2027. When it does, add it to `/robots.txt` and to the live checks' copy. Until then the only thing that asks Google not to train is the Content Signal `ai-train=no`, which Google's page doesn't say it follows.
