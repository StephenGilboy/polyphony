---
id: FU-530
picked_up_by: "FER-0003"
status: "open"
---

INFRA-0007: FER-0003 on staging sends from `mail_sending_domain` (staging's own host, onboarded to Email Sending by the bootstrap), puts `mail_capture_address` (a sensitive staging output) on staging's sign-in allowlist, and reads the link in its live replay with `development/live/mail-capture/client.mjs` (`takeSignInLinks`). Sending to arbitrary recipients needs Workers Paid (E2: yes).
