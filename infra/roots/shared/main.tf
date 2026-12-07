# What both environments use: today, the three state buckets (D-47). They are
# made by the state bootstrap (development/scripts/infra/lib/state-bootstrap.mjs,
# called by INFRA-0004's bootstrap command) and imported here, so they are
# under drift too. Their R2 tokens are not managed here: a token's value
# would sit in this state (D-47).

locals {
  roots = toset(["staging", "production", "shared"])
}

import {
  for_each = local.roots
  to       = cloudflare_r2_bucket.state[each.key]
  id       = "${var.account_id}/polyphony-tfstate-${each.key}/default"
}

resource "cloudflare_r2_bucket" "state" {
  for_each = local.roots

  account_id = var.account_id
  name       = "polyphony-tfstate-${each.key}"

  lifecycle {
    prevent_destroy = true
  }
}

output "state_buckets" {
  value = sort([for b in cloudflare_r2_bucket.state : b.name])
}
