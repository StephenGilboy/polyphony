---
id: FU-954
status: "open"
---

FU-877's review (2026-12-23): in `edge/packages/fugue/src/api.ts`, `free`, `withRun` and `withRaw` free a WASM handle after the call it was made for, even if that call trapped and reset the module. The generated `free()` then gives the old handle's address to the new module and doesn't check it. In a probe with other handles already live in the new module, such a stale `free()` released those handles, with no error. Today it runs straight after the reset, before any handle is made again, so it throws and is caught: nothing is known to go wrong. Free a handle only if the runtime's `generation` is still the one it was made in, in one shared helper, with a test that resets the module, makes another handle, and shows that the late free leaves it alone. Check the other packages on `@polyphony/wasm-runtime` for the same pattern.
