# Email Sending on a subdomain, and optionally Email Routing's DNS on a
# subdomain (for staging's capture). Built and tested; no root calls it yet:
# production sending belongs to the email-domain onboarding (human-gated),
# FER-0003 and ANT-0005.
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

variable "sending_subdomain" {
  description = "The hostname mail is sent from."
  type        = string
}

variable "routing_subdomain" {
  description = "A hostname whose inbound mail Email Routing receives, or null."
  type        = string
  default     = null
}

resource "cloudflare_email_sending_subdomain" "this" {
  zone_id = var.zone_id
  name    = var.sending_subdomain
}

resource "cloudflare_email_routing_dns" "this" {
  count = var.routing_subdomain == null ? 0 : 1

  zone_id = var.zone_id
  name    = var.routing_subdomain
}

output "sending_subdomain" {
  value = cloudflare_email_sending_subdomain.this.name
}
