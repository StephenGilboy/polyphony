---
group: "2026-12-06 hardening"
---

### D-38 The chat's model can never act beyond the visitor's reach [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
Prompt injection is assumed to succeed; the limit is what the model can reach. Overture's chat model gets Tools only through Overture's service Grant, which holds the Public scope and nothing else (OQ-01), and every public Tool is read-only (product non-goals). So whatever a Tool result, profile text or visitor says, the model can at most read public material. The system prompt is not a security boundary and no rule depends on it. Model output is rendered as escaped text; links render only for an allowlist of hosts in config; no HTML, images or scripts from model output. Tool results we return to anyone's client are plain data in text content, never phrased as instructions (B6). A daily cap (D-29) bounds cost.
*Why:* filters for injected text fail open; removing the capability does not.
