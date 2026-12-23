# Staging and production call the same modules and differ only in
# terraform.tfvars, apart from what only staging has (its Access application
# from INFRA-0005) and what only production has (the zone's rate limiting
# rule, D-365, and the Turnstile widgets of Fermata, FU-497, and Overture,
# OVT-0007; staging uses Cloudflare's test pair). The infra gate step checks
# that production calls no other module staging doesn't.

variable "zone_id" {
  description = "The zone's id, from an environment secret (D-06)."
  type        = string
  sensitive   = true
}

variable "environment" {
  description = "staging or production (terraform.tfvars)."
  type        = string
}

variable "host" {
  description = "The host Polyphony's routes are on (D-46), from the deploy config's POLYPHONY_PRODUCTION_HOST (TF_VAR_host, set by infra-plan.sh; PLAT-0006, D-104)."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]([a-z0-9-]*[a-z0-9])?$", var.host))
    error_message = "host must be a lower-case DNS name (no scheme, port, path, wildcard or trailing dot)."
  }
}

variable "storage" {
  description = "Each component's storage (modules/storage)."
  type = map(object({
    d1    = optional(bool, false)
    kv    = optional(bool, false)
    r2    = optional(bool, false)
    queue = optional(bool, false)
    keep = optional(object({
      lock_days   = optional(number)
      delete_days = number
    }))
  }))
}

variable "cadence_mcp_rate_limit" {
  description = "Requests one address may make to Cadence's /mcp in 10 seconds at one data centre (FU-635, D-365), from the production jobs' TF_VAR_cadence_mcp_rate_limit secret."
  type        = number
  sensitive   = true
}

module "zone_facts" {
  source = "../../modules/zone-facts"

  account_id = var.account_id
  zone_id    = var.zone_id
  host       = var.host
}

module "storage" {
  source = "../../modules/storage"

  account_id  = var.account_id
  environment = var.environment
  components  = var.storage
}

# Production's own (D-365): the zone's one rate limiting rule. Staging's
# Workers are behind Access, and a zone has one rule entry point.
module "rate_limit" {
  source = "../../modules/rate-limit"

  zone_id             = var.zone_id
  component           = "cadence"
  environment         = var.environment
  path                = "/mcp"
  requests_per_period = var.cadence_mcp_rate_limit
}

# D-368 (CAD-0005): production's host record, the apex. Proxied to 100::, so
# only the Workers' routes answer; nothing else serves the host.
module "dns" {
  source = "../../modules/dns"

  zone_id     = var.zone_id
  environment = var.environment
  records = {
    host = { name = var.host, type = "AAAA", content = "100::", proxied = true }
  }
}

# FU-497 (CAD-0005): Fermata's production widget, on production's host only.
module "fermata_turnstile" {
  source = "../../modules/turnstile"

  account_id  = var.account_id
  component   = "fermata"
  environment = var.environment
  domains     = [var.host]
}

output "fermata_turnstile_sitekey" {
  description = "Fermata's public site key, read by the deploy (production-facts.mjs)."
  value       = module.fermata_turnstile.sitekey
}

output "fermata_turnstile_secret" {
  description = "Fermata's widget secret, written by the deploy as Fermata's TURNSTILE_SECRET."
  value       = module.fermata_turnstile.secret
  sensitive   = true
}

# OVT-0007 (D-46): Overture's production widget for the public chat, on
# production's host only. Staging's chat uses Cloudflare's test pair (D-267).
module "overture_turnstile" {
  source = "../../modules/turnstile"

  account_id  = var.account_id
  component   = "overture"
  environment = var.environment
  domains     = [var.host]
}

output "overture_turnstile_sitekey" {
  description = "Overture's public site key, read by the deploy (production-facts.mjs) into the CHAT var."
  value       = module.overture_turnstile.sitekey
}

output "overture_turnstile_secret" {
  description = "Overture's widget secret, written by the deploy as Overture's CHAT_TURNSTILE_SECRET."
  value       = module.overture_turnstile.secret
  sensitive   = true
}

output "zone_facts" {
  description = "Read by development/scripts/infra/lib/zone-facts.mjs."
  value       = module.zone_facts.facts
}

output "zone_id" {
  value     = module.zone_facts.zone_id
  sensitive = true
}

output "storage" {
  description = "Storage ids by component, for wrangler (INFRA-0004)."
  value = {
    d1     = module.storage.d1
    kv     = module.storage.kv
    r2     = module.storage.r2
    queues = module.storage.queues
  }
}
