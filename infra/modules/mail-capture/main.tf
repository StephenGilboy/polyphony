# Staging's mail capture rule (INFRA-0007, D-280): one literal Email Routing
# rule that hands mail for the capture address to the staging capture
# Worker. Staging only: environment accepts nothing else, and only the
# staging root may call this module (static checks). The rule exists only
# once the Worker does (worker_deployed, from the root's Workers lookup), so
# the order of the first apply and the first deploy never matters (FU-531).
# Email Routing's DNS on staging's host and the Email Sending subdomain are
# the bootstrap's, made once with the Owner's token (Dec 10 decision): CI's
# deploy token can't write zone settings on the shared zone.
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
  description = "The Worker the rule names, without hyphens (D-46): mailcapture."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9]*$", var.component))
    error_message = "component must be lower-case letters and digits, starting with a letter, with no hyphen."
  }
}

variable "environment" {
  description = "Always staging: no other environment has a capture store (D-280)."
  type        = string
  validation {
    condition     = var.environment == "staging"
    error_message = "the mail capture rule exists only in staging (D-280)."
  }
}

variable "host" {
  description = "Staging's host; the capture address is on it and nowhere else."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]([a-z0-9-]*[a-z0-9])?$", var.host))
    error_message = "host must be a lower-case DNS name."
  }
}

variable "local_part" {
  description = "The capture address's local part: one fixed lower-case word, no subaddress."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,30}[a-z0-9]$", var.local_part))
    error_message = "local_part must be one lower-case word (letters, digits, inner hyphens), with no + or dot."
  }
}

variable "worker_name" {
  description = "The capture Worker the rule hands mail to."
  type        = string
  validation {
    condition     = var.worker_name == "polyphony-mail-capture-staging"
    error_message = "the rule may hand mail only to polyphony-mail-capture-staging (D-280)."
  }
}

variable "worker_deployed" {
  description = "Whether the account lists the capture Worker yet; no rule until it does."
  type        = bool
}

locals {
  address = "${var.local_part}@${var.host}"
}

resource "cloudflare_email_routing_rule" "capture" {
  count = var.worker_deployed ? 1 : 0

  zone_id  = var.zone_id
  name     = "polyphony-${var.component}-${var.environment}"
  enabled  = true
  matchers = [{ type = "literal", field = "to", value = local.address }]
  actions  = [{ type = "worker", value = [var.worker_name] }]
}

output "address" {
  description = "The capture address: deploy config for the capture Worker and Fermata's staging allowlist (FU-530)."
  value       = local.address
  sensitive   = true
}

output "rules" {
  description = "How many capture rules exist: 0 until the Worker is deployed, then 1."
  value       = length(cloudflare_email_routing_rule.capture)
}
