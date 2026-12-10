# Polyphony's account-wide alerts (OPS-0004, D-305, D-306): the spend alert
# and the Workers error alert, both by email only. Only the shared root calls
# this module, because both alerts are account-wide: Cloudflare's budget alert
# watches the whole account's usage-based spend, and its Workers Issues alert
# here has no per-Worker filter. Every address and the spend threshold come
# from environment secrets (D-06, D-104); none has a default, so a missing one
# fails the plan rather than making an alert that goes nowhere.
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
  description = "The name part these alerts share."
  type        = string
  default     = "alerts"
  validation {
    condition     = can(regex("^[a-z][a-z0-9]*$", var.component))
    error_message = "component must be lower-case letters and digits."
  }
}

variable "environment" {
  description = "The root that applies these alerts: shared (they are account-wide)."
  type        = string
  validation {
    condition     = var.environment == "shared"
    error_message = "the account-wide alerts belong to the shared root."
  }
}

variable "alert_emails" {
  description = "Who hears of every alert, from an environment secret (TF_VAR_alert_emails)."
  type        = list(string)
  sensitive   = true
  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "the account-wide alerts need at least one destination (TF_VAR_alert_emails)."
  }
}

variable "budget_alert_limit" {
  description = "The month's usage-based spend, in US dollars, at which the budget alert fires, from an environment secret (TF_VAR_budget_alert_limit)."
  type        = string
  sensitive   = true
  validation {
    condition     = can(regex("^[0-9]+(\\.[0-9]{1,2})?$", var.budget_alert_limit)) && tonumber(var.budget_alert_limit) > 0
    error_message = "budget_alert_limit must be a dollar amount greater than zero, such as 25 or 25.50."
  }
}

locals {
  # Email only: no webhook or paging service holds a Polyphony secret (D-305).
  mechanisms = { email = [for e in var.alert_emails : { id = e }] }
}

# The account's usage-based spend this billing cycle passes the threshold
# (projected daily by Cloudflare; it never blocks anything).
resource "cloudflare_notification_policy" "budget" {
  account_id  = var.account_id
  name        = "polyphony-${var.component}budget-${var.environment}"
  description = "Polyphony: this month's usage-based spend has passed the budget threshold (OPS-0004; runbook development/runbooks/alerts.md)."
  alert_type  = "billing_budget_alert"
  enabled     = true
  filters     = { total_spend_dollars = [var.budget_alert_limit] }
  mechanisms  = local.mechanisms
}

# Workers Issues found a new or returning failure in any Worker on the
# account. It fires only for Workers with Issues switched on (OPS-0004 PR 3).
resource "cloudflare_notification_policy" "issues" {
  account_id  = var.account_id
  name        = "polyphony-${var.component}issues-${var.environment}"
  description = "Polyphony: a Worker has a new or returning failure (OPS-0004; runbook development/runbooks/alerts.md)."
  alert_type  = "workers_observability_real_time_issue"
  enabled     = true
  mechanisms  = local.mechanisms
}

output "policy_names" {
  description = "The alerts' names, for the runbook and the drift report."
  value       = sort([cloudflare_notification_policy.budget.name, cloudflare_notification_policy.issues.name])
}
