# The account-wide alerts (OPS-0004, D-305, D-306): the spend alert and the
# Workers error alert. They live here because each covers the whole account,
# so one root applies them once; the production job applies this root after
# Stephen's approval (runbook deploy.md). The addresses and the threshold are
# environment secrets of the production, production-plan and drift jobs, with
# no default: a missing one fails the plan by name (D-06, D-104).

variable "alert_emails" {
  description = "Who hears of every alert, a JSON list from an environment secret (TF_VAR_alert_emails)."
  type        = list(string)
  sensitive   = true
}

variable "budget_alert_limit" {
  description = "The month's usage-based spend, in US dollars, at which the budget alert fires, from an environment secret (TF_VAR_budget_alert_limit)."
  type        = string
  sensitive   = true
}

module "observability" {
  source = "../../modules/observability"

  account_id         = var.account_id
  environment        = "shared"
  alert_emails       = var.alert_emails
  budget_alert_limit = var.budget_alert_limit
}

output "alert_policies" {
  description = "The account-wide alerts' names (runbook alerts.md)."
  value       = module.observability.policy_names
}
