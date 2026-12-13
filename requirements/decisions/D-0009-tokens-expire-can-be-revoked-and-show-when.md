---
group: ""
---

### D-09 Tokens expire, can be revoked, and show when they were last used [DECIDED 2026-12-05]
Showing the permission lockdown is a main point of the project. Under D-08: Access tokens live 1 hour; a Grant (and its Refresh token) expires after its lifetime (OQ-03) and can be revoked by its Subject or the Owner at any time; a revoked or expired Grant fails on its next call. Cadence records last-used per Grant, written at most once a minute per Grant so a busy client doesn't turn every call into a write.
