# Polyphony's own DNS records (D-44: staging's host record is Polyphony's;
# the apex record is not, so production calls zone-facts, not this module).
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

variable "environment" {
  description = "staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "records" {
  description = "Records by key: a hostname this environment owns and its value."
  type = map(object({
    name    = string
    type    = string
    content = string
    proxied = bool
  }))
  validation {
    condition     = alltrue([for r in values(var.records) : contains(["A", "AAAA", "CNAME"], r.type)])
    error_message = "records may be A, AAAA or CNAME."
  }
}

resource "cloudflare_dns_record" "this" {
  for_each = var.records

  zone_id = var.zone_id
  name    = each.value.name
  type    = each.value.type
  content = each.value.content
  proxied = each.value.proxied
  ttl     = 1
  comment = "polyphony-dns-${var.environment}"
}

output "hostnames" {
  description = "The hostnames this module manages, by key."
  value       = { for k, r in var.records : k => r.name }
}
