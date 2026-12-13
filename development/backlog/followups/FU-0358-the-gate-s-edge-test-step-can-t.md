---
id: FU-358
picked_up_by: "The next story that touches the gate's edge-test step (CTR-0003's owner), or OPS-0002"
status: "open"
---

The gate's `edge-test` step can't run on macOS: `loopback_up` (from CTR-0003) uses Linux ioctl numbers and the interface name `lo`, so it fails with "OSError: [Errno 6] Device not configured". On macOS loopback is already up (`lo0`) and the step doesn't run in a network namespace, so `loopback_up` should do nothing there (or detect the platform and skip), with a gate scenario pinning the Linux path. Found on Stephen's Mac run of the a11y step (PR #55); `pnpm -r run test` directly passes.
