# Polyphony's own DNS records: staging's host record (D-44) and, since
# CAD-0005, production's host record on the apex (D-368). Mail records (MX,
# SPF, DMARC) are never Polyphony's and this module can't make them.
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

  # D-368: removing the host's record takes every route offline; a plan that
  # would destroy it fails instead. Removing it on purpose is a code change.
  lifecycle {
    prevent_destroy = true
  }
}

output "hostnames" {
  description = "The hostnames this module manages, by key."
  value       = { for k, r in var.records : k => r.name }
}
