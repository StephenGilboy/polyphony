# Staging and production call the same modules and differ only in
# terraform.tfvars, apart from what only staging has (its own host record
# here, and its Access application from INFRA-0005). The infra gate step
# checks that production calls no module staging doesn't.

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
