# One Turnstile widget for one Worker in one environment (D-46). Called by
# the Worker's own story (OVT-0007 for Overture; Fermata's production widget
# is FU-497). Fermata's staging creates no widget: it uses Cloudflare's
# public test pair, committed as staging's vars (FER-0003 PR 3c, D-267).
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

variable "component" {
  description = "The Worker the widget belongs to (D-46), for example overture."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9]*$", var.component))
    error_message = "component must be lower-case letters and digits, starting with a letter, with no hyphen."
  }
}

variable "environment" {
  description = "staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "domains" {
  description = "Hostnames the widget may be used on."
  type        = list(string)
  validation {
    condition     = length(var.domains) > 0
    error_message = "a widget needs at least one domain."
  }
}

variable "mode" {
  description = "managed, non-interactive or invisible."
  type        = string
  default     = "managed"
  validation {
    condition     = contains(["managed", "non-interactive", "invisible"], var.mode)
    error_message = "mode must be managed, non-interactive or invisible."
  }
}

resource "cloudflare_turnstile_widget" "this" {
  account_id = var.account_id
  name       = "polyphony-${var.component}-${var.environment}"
  domains    = var.domains
  mode       = var.mode
}

output "name" {
  value = cloudflare_turnstile_widget.this.name
}

output "sitekey" {
  description = "The public site key."
  value       = cloudflare_turnstile_widget.this.sitekey
}

# CAD-0005 (FU-497): the deploy writes it as the Worker's secret, read from
# the root's sensitive output; it lives only in the encrypted state and the
# Worker's secret store.
output "secret" {
  description = "The widget's secret key."
  value       = cloudflare_turnstile_widget.this.secret
  sensitive   = true
}
