mock_provider "cloudflare" {}

variables {
  account_id  = format("%032d", 1)
  component   = "overture"
  environment = "staging"
  domains     = ["staging.example.test"]
}

run "names_the_widget_for_its_worker_and_environment" {
  command = plan

  assert {
    condition     = cloudflare_turnstile_widget.this.name == "polyphony-overture-staging"
    error_message = "the widget is polyphony-<component>-<environment>"
  }
  assert {
    condition     = can(regex("^polyphony-[a-z][a-z0-9]*-(staging|production)$", cloudflare_turnstile_widget.this.name))
    error_message = "the name matches the naming rule"
  }
}

run "refuses_a_widget_with_no_component" {
  command = plan
  variables {
    component = ""
  }
  expect_failures = [var.component]
}

run "refuses_a_component_with_a_hyphen_or_capitals" {
  command = plan
  variables {
    component = "Over-ture"
  }
  expect_failures = [var.component]
}

run "refuses_a_shortened_environment" {
  command = plan
  variables {
    environment = "prod"
  }
  expect_failures = [var.environment]
}

run "outputs_the_secret_as_sensitive_only" {
  command = plan
  assert {
    condition     = issensitive(output.secret)
    error_message = "the widget's secret is a sensitive output (CAD-0005)"
  }
}
