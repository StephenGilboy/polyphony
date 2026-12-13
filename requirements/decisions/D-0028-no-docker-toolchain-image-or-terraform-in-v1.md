---
group: "2026-12-06 fit review"
---

### D-28 No Docker toolchain image or Terraform in v1 [DECIDED 2026-12-06, amends D-16]
Pins live in `rust-toolchain.toml`, `.node-version` and the `packageManager` field; hosted CI reads the same files. Each Worker's routes and bindings live in its `wrangler.jsonc`. The few account steps wrangler can't do (onboarding the email domain, DNS for it, Turnstile site keys) are HUMAN checklist items in the story that needs them.
*Why:* a toolchain image earns its keep when it pins native tools and a self-hosted runner, and Terraform when there are containers and machines to manage. Polyphony has neither; an image and a Terraform state would be two more things to keep in sync with wrangler for no gain. Revisit if config drift ever bites.
