# OPS-0004: the account-wide alerts, on the mock provider. Addresses are built
# with format() so none is written into the repo (D-06), and the threshold is
# a fixture value, not a real limit.
mock_provider "cloudflare" {
  mock_resource "cloudflare_notification_policy" {
    defaults = {
      id = "000000000000000000000000000000e1"
    }
  }
}

variables {
  account_id         = "000000000000000000000000000000a0"
  environment        = "shared"
  alert_emails       = [format("%s@%s", "alerts", "example.test")]
  budget_alert_limit = "12.34"
}

run "spend_and_issues_alerts_by_email_only" {
  command = apply

  assert {
    condition     = cloudflare_notification_policy.budget.alert_type == "billing_budget_alert"
    error_message = "the spend alert is Cloudflare's budget alert"
  }
  assert {
    condition     = length(cloudflare_notification_policy.budget.filters.total_spend_dollars) == 1 && nonsensitive(cloudflare_notification_policy.budget.filters.total_spend_dollars[0]) == "12.34"
    error_message = "the threshold is the variable's, never a number in code"
  }
  assert {
    condition     = cloudflare_notification_policy.issues.alert_type == "workers_observability_real_time_issue"
    error_message = "the error alert is Workers Issues'"
  }
  assert {
    condition     = alltrue([for p in [cloudflare_notification_policy.budget, cloudflare_notification_policy.issues] : p.enabled && length(nonsensitive(p.mechanisms.email)) == 1])
    error_message = "both alerts are on and go to the configured addresses"
  }
  assert {
    condition     = alltrue([for p in [cloudflare_notification_policy.budget, cloudflare_notification_policy.issues] : p.mechanisms.webhooks == null && p.mechanisms.pagerduty == null])
    error_message = "email is the only way an alert leaves Cloudflare"
  }
  assert {
    condition     = jsonencode(output.policy_names) == jsonencode(["polyphony-alertsbudget-shared", "polyphony-alertsissues-shared"])
    error_message = "names follow polyphony-<component>-<root>"
  }
}

run "no_destination_fails_the_plan" {
  command = plan
  variables {
    alert_emails = []
  }
  expect_failures = [var.alert_emails]
}

run "a_threshold_that_is_not_a_dollar_amount_fails_the_plan" {
  command = plan
  variables {
    budget_alert_limit = "0"
  }
  expect_failures = [var.budget_alert_limit]
}

run "a_threshold_with_words_fails_the_plan" {
  command = plan
  variables {
    budget_alert_limit = "ten"
  }
  expect_failures = [var.budget_alert_limit]
}

run "only_the_shared_root_applies_it" {
  command = plan
  variables {
    environment = "production"
  }
  expect_failures = [var.environment]
}
