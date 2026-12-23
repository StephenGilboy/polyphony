# Each component's (Worker's) storage in one environment: at most one D1
# database, KV namespace, R2 bucket and queue, each named
# polyphony-<component>-<environment> (D-46). ARP-0005, TON-0003 and ANT-0008
# add their components here; INFRA-0004 hands the ids to wrangler.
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

variable "environment" {
  description = "staging, production, or shared (shared root only)."
  type        = string
  validation {
    condition     = contains(["staging", "production", "shared"], var.environment)
    error_message = "environment must be staging, production or shared."
  }
}

variable "components" {
  description = "Storage by component (a Worker name)."
  type = map(object({
    d1    = optional(bool, false)
    kv    = optional(bool, false)
    r2    = optional(bool, false)
    queue = optional(bool, false)
    # How long the bucket keeps what is in it (OPS-0005, D-396, D-398):
    # nothing outlives delete_days, and with lock_days a backup set can't be
    # changed or deleted before then.
    keep = optional(object({
      lock_days   = optional(number)
      delete_days = number
    }))
  }))
  default = {}
  validation {
    condition     = alltrue([for c in keys(var.components) : can(regex("^[a-z][a-z0-9]*$", c))])
    error_message = "component names must be lower-case letters and digits, starting with a letter, with no hyphen."
  }
  validation {
    condition     = alltrue([for s in values(var.components) : s.keep == null ? true : s.r2 && s.keep.delete_days >= 1 && (s.keep.lock_days == null ? true : s.keep.lock_days >= 1 && s.keep.delete_days > s.keep.lock_days)])
    error_message = "keep needs an R2 bucket, a deletion after at least a day, and any lock to last at least a day and end before it."
  }
}

resource "cloudflare_d1_database" "this" {
  for_each = { for c, s in var.components : c => s if s.d1 }

  account_id = var.account_id
  name       = "polyphony-${each.key}-${var.environment}"

  # Cloudflare's default, stated: the API always reports it, and provider
  # 5.30.0 plans an update on every run when the configuration leaves it out.
  read_replication = { mode = "disabled" }

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_workers_kv_namespace" "this" {
  for_each = { for c, s in var.components : c => s if s.kv }

  account_id = var.account_id
  title      = "polyphony-${each.key}-${var.environment}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket" "this" {
  for_each = { for c, s in var.components : c => s if s.r2 }

  account_id = var.account_id
  name       = "polyphony-${each.key}-${var.environment}"

  lifecycle {
    prevent_destroy = true
  }
}

# A lock outranks the lifecycle rule and holds against every writer. The
# deploy's own token could still lift it (threat model, the backup bucket).
resource "cloudflare_r2_bucket_lock" "this" {
  for_each = { for c, s in var.components : c => s.keep if try(s.keep.lock_days, null) != null }

  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.this[each.key].name
  rules = [{
    id        = "sets"
    enabled   = true
    prefix    = "sets/"
    condition = { type = "Age", max_age_seconds = each.value.lock_days * 86400 }
  }]

  lifecycle {
    prevent_destroy = true
  }
}

# No prefix: sets/, before-restore/ and anything else, so nothing outlives it.
resource "cloudflare_r2_bucket_lifecycle" "this" {
  for_each = { for c, s in var.components : c => s.keep if s.keep != null }

  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.this[each.key].name
  rules = [{
    id         = "delete-old"
    enabled    = true
    conditions = { prefix = "" }
    delete_objects_transition = {
      condition = { type = "Age", max_age = each.value.delete_days * 86400 }
    }
    abort_multipart_uploads_transition = {
      condition = { type = "Age", max_age = 86400 }
    }
  }]

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_queue" "this" {
  for_each = { for c, s in var.components : c => s if s.queue }

  account_id = var.account_id
  queue_name = "polyphony-${each.key}-${var.environment}"
}

output "d1" {
  description = "D1 database ids by component."
  value       = { for c, r in cloudflare_d1_database.this : c => r.id }
}

output "kv" {
  description = "KV namespace ids by component."
  value       = { for c, r in cloudflare_workers_kv_namespace.this : c => r.id }
}

output "r2" {
  description = "R2 bucket names by component."
  value       = { for c, r in cloudflare_r2_bucket.this : c => r.name }
}

output "queues" {
  description = "Queue ids by component."
  value       = { for c, r in cloudflare_queue.this : c => r.id }
}

output "names" {
  description = "Every name this module creates."
  value = concat(
    [for r in cloudflare_d1_database.this : r.name],
    [for r in cloudflare_workers_kv_namespace.this : r.title],
    [for r in cloudflare_r2_bucket.this : r.name],
    [for r in cloudflare_queue.this : r.queue_name],
  )
}
