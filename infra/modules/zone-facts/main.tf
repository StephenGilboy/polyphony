# Reads, never changes, the zone settings and rules Polyphony's routes rely
# on (D-44, D-47). The rule check itself is
# development/scripts/infra/lib/zone-assert.mjs, run on this module's `facts`
# output by infra-plan.sh; Page Rules have no data source, so that script
# reads them through the API with the same read-only token.
terraform {
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
  }
}

variable "account_id" {
  description = "The account's id, from an environment secret (D-06)."
  type        = string
  sensitive   = true
}

variable "zone_id" {
  description = "The zone's id, from an environment secret (D-06)."
  type        = string
  sensitive   = true
}

variable "host" {
  description = "The host Polyphony's routes are on (D-46)."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.host))
    error_message = "host must be a lower-case hostname."
  }
}

locals {
  # Phases whose rules could rewrite, redirect or re-route a request before a
  # Worker sees it.
  zone_phases = [
    "http_request_transform",
    "http_request_late_transform",
    "http_request_dynamic_redirect",
    "http_request_origin",
  ]
  account_phases = ["http_request_redirect"]
}

data "cloudflare_zone_setting" "always_use_https" {
  zone_id    = var.zone_id
  setting_id = "always_use_https"

  lifecycle {
    postcondition {
      condition     = self.value != null
      error_message = "Always Use HTTPS is unreadable; the token needs Zone Settings Read."
    }
  }
}

data "cloudflare_url_normalization_settings" "this" {
  zone_id = var.zone_id

  lifecycle {
    postcondition {
      condition     = self.type != null
      error_message = "URL normalization is unreadable; the token needs Zone Transform Rules Read."
    }
  }
}

data "cloudflare_rulesets" "zone" {
  zone_id = var.zone_id

  lifecycle {
    postcondition {
      condition     = self.rulesets != null
      error_message = "The zone's rulesets are unreadable; the token needs Zone Transform Rules Read, Dynamic URL Redirects Read and Origin Rules Read."
    }
  }
}

data "cloudflare_rulesets" "account" {
  account_id = var.account_id

  lifecycle {
    postcondition {
      condition     = self.rulesets != null
      error_message = "The account's rulesets are unreadable; the token needs Account Mass URL Redirects Read."
    }
  }
}

data "cloudflare_ruleset" "zone" {
  for_each = { for r in data.cloudflare_rulesets.zone.rulesets : r.id => r if contains(local.zone_phases, r.phase) && r.kind == "zone" }

  zone_id = var.zone_id
  id      = each.key
}

data "cloudflare_ruleset" "account" {
  for_each = { for r in data.cloudflare_rulesets.account.rulesets : r.id => r if contains(local.account_phases, r.phase) && r.kind == "root" }

  account_id = var.account_id
  id         = each.key
}

output "facts" {
  description = "What the zone check reads: settings, and every rule in the phases above."
  value = {
    host              = var.host
    always_use_https  = data.cloudflare_zone_setting.always_use_https.value
    url_normalization = { type = data.cloudflare_url_normalization_settings.this.type, scope = data.cloudflare_url_normalization_settings.this.scope }
    rulesets = concat(
      [for id, rs in data.cloudflare_ruleset.zone : {
        id    = id
        scope = "zone"
        phase = rs.phase
        name  = rs.name
        rules = [for r in coalesce(rs.rules, []) : { id = r.id, enabled = r.enabled, expression = r.expression, action = r.action, description = r.description }]
      }],
      [for id, rs in data.cloudflare_ruleset.account : {
        id    = id
        scope = "account"
        phase = rs.phase
        name  = rs.name
        rules = [for r in coalesce(rs.rules, []) : { id = r.id, enabled = r.enabled, expression = r.expression, action = r.action, description = r.description }]
      }],
    )
  }
}

output "zone_id" {
  description = "For the Page Rules read in zone-facts.mjs."
  value       = var.zone_id
  sensitive   = true
}
