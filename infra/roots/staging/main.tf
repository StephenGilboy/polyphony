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
  description = "The host Polyphony's routes are on (D-46), from terraform.tfvars."
  type        = string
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
