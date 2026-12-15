# The zone's rate limiting rule (FU-635, D-365): requests to one path are
# counted per address and data centre, and an address over the limit is
# blocked for the period, before any Worker runs. A zone has one
# http_ratelimit entry point ruleset and the free plan one rule, so this
# module declares the whole entry point, and only production calls it:
# staging and production can share the zone, and staging's Workers are
# behind Access. The rule uses only what every plan allows: the path, the
# address, a 10 second period and a 10 second block.
terraform {
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
  }
}

variable "zone_id" {
  description = "The zone's id, from an environment secret (D-06)."
  type        = string
  sensitive   = true
}

variable "component" {
  description = "The Worker the rule protects (D-46), for example cadence."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9]*$", var.component))
    error_message = "component must be lower-case letters and digits, starting with a letter, with no hyphen."
  }
}

variable "environment" {
  description = "production (only production calls this module)."
  type        = string
  validation {
    condition     = var.environment == "production"
    error_message = "environment must be production: the zone's one rate limiting rule is production's (D-365)."
  }
}

variable "path" {
  description = "The exact path counted, for example /mcp."
  type        = string
  validation {
    condition     = can(regex("^/[a-z0-9/_-]*$", var.path))
    error_message = "path must start with / and hold only lower-case letters, digits, /, _ and -."
  }
}

variable "requests_per_period" {
  description = "Requests one address may make to the path in 10 seconds at one data centre, from an environment secret (D-06); never a number in the repo."
  type        = number
  sensitive   = true
  validation {
    condition     = var.requests_per_period >= 1 && floor(var.requests_per_period) == var.requests_per_period
    error_message = "requests_per_period must be a whole number of at least 1."
  }
}

resource "cloudflare_ruleset" "this" {
  zone_id     = var.zone_id
  name        = "polyphony-${var.component}-${var.environment}"
  description = "Polyphony: ${var.component}'s ${var.path} per address (D-365)"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules = [{
    description = "Block an address over the ${var.path} limit (FU-635, D-365)"
    expression  = "(http.request.uri.path eq \"${var.path}\")"
    action      = "block"
    enabled     = true
    ratelimit = {
      characteristics     = ["ip.src", "cf.colo.id"]
      period              = 10
      requests_per_period = var.requests_per_period
      mitigation_timeout  = 10
    }
  }]
}
