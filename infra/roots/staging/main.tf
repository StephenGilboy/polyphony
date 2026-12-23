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
  description = "The host Polyphony's routes are on (D-46), from the deploy config's POLYPHONY_STAGING_HOST (TF_VAR_host, set by infra-plan.sh; PLAT-0006, D-104)."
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

# Staging only: its host record is Polyphony's own (D-44). A proxied
# placeholder; the Workers' routes answer on it.
module "dns" {
  source = "../../modules/dns"

  zone_id     = var.zone_id
  environment = var.environment
  records = {
    host = { name = var.host, type = "AAAA", content = "100::", proxied = true }
  }
}

# Staging only: Cloudflare Access in front of the whole host (D-46,
# INFRA-0005). Owner and alert addresses come from environment secrets
# (D-104, D-06); production's host from the deploy config; the rest from
# terraform.tfvars.
variable "production_host" {
  description = "Production's host, which no Access application may cover, from the deploy config's POLYPHONY_PRODUCTION_HOST (TF_VAR_production_host, set by infra-plan.sh; PLAT-0006)."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]([a-z0-9-]*[a-z0-9])?$", var.production_host))
    error_message = "production_host must be a lower-case DNS name (no scheme, port, path, wildcard or trailing dot)."
  }
}

variable "access_owner_emails" {
  description = "Who the Access Allow policy admits, from an environment secret (TF_VAR_access_owner_emails)."
  type        = list(string)
  sensitive   = true
}

variable "alert_emails" {
  description = "Who hears of staging's alerts (the service-token expiry alert), a JSON list from an environment secret (TF_VAR_alert_emails)."
  type        = list(string)
  sensitive   = true
}

variable "access_secret_versions" {
  description = "A bump rotates that token's secret (access-rotate.sh)."
  type        = map(number)
}

variable "access_previous_secret_expires_at" {
  description = "A rotation's grace period for the previous secret, RFC 3339 (access-rotate.sh --grace)."
  type        = map(string)
}

variable "access_generations" {
  description = "A bump replaces that token (access-rotate.sh --renew)."
  type        = map(number)
}

variable "access_disabled_tokens" {
  description = "Live tokens switched off without rotating them (ci, owner, agent)."
  type        = list(string)
}

variable "access_agent_expiry_warning_days" {
  description = "The drift check fails when the agents' token (D-285) expires within this many days."
  type        = number
}

variable "access_expiry_warning_days" {
  description = "The drift check fails when the CI or owner token expires within this many days (an operational window)."
  type        = number
}

module "access" {
  source = "../../modules/access"

  account_id                 = var.account_id
  environment                = var.environment
  host                       = var.host
  production_host            = var.production_host
  owner_emails               = var.access_owner_emails
  alert_emails               = var.alert_emails
  secret_versions            = var.access_secret_versions
  previous_secret_expires_at = var.access_previous_secret_expires_at
  generations                = var.access_generations
  disabled                   = var.access_disabled_tokens
  expiry_warning_days        = var.access_expiry_warning_days
  agent_expiry_warning_days  = var.access_agent_expiry_warning_days
}

output "access_aud" {
  description = "For the staging Workers' JWT check (INFRA-0004 passes it on)."
  value       = module.access.aud
}

output "access_team_domain" {
  description = "For the staging Workers' JWT check (INFRA-0004 passes it on)."
  value       = module.access.team_domain
}

output "access_strict_service_token_auth" {
  description = "The account-wide strict service token setting; reported by the Access check, not required (Q3)."
  value       = module.access.strict_service_token_auth
}

output "access_tokens" {
  description = "Ids, client ids and expiry of the CI and owner tokens, for the deploy (CAD-0010 maps the client ids); never committed."
  value       = module.access.tokens
}

output "access_secrets" {
  description = "Read only through development/scripts/infra/access-token.sh."
  value       = module.access.secrets
  sensitive   = true
}

output "access_facts" {
  description = "Read by development/scripts/infra/lib/access-assert.mjs."
  value       = module.access.facts
}
