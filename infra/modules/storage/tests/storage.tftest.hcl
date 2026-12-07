mock_provider "cloudflare" {}

variables {
  account_id  = format("%032d", 1)
  environment = "staging"
  components = {
    tonic    = { kv = true }
    arpeggio = { d1 = true, r2 = true, queue = true }
  }
}

run "names_every_resource_for_its_component_and_environment" {
  command = plan

  assert {
    condition     = alltrue([for n in output.names : can(regex("^polyphony-[a-z][a-z0-9]*-(staging|production|shared)$", n))])
    error_message = "every name matches the naming rule"
  }
  assert {
    condition     = toset(output.names) == toset(["polyphony-tonic-staging", "polyphony-arpeggio-staging", "polyphony-arpeggio-staging", "polyphony-arpeggio-staging"])
    error_message = "names are polyphony-<component>-<environment>"
  }
  assert {
    condition     = length(output.names) == 4
    error_message = "one resource per kind asked for"
  }
  assert {
    condition     = keys(output.r2) == ["arpeggio"] && output.r2["arpeggio"] == "polyphony-arpeggio-staging"
    error_message = "outputs are keyed by component"
  }
}

run "creates_nothing_for_an_empty_map" {
  command = plan
  variables {
    components = {}
  }
  assert {
    condition     = length(output.names) == 0
    error_message = "empty map, no storage"
  }
}

run "refuses_a_component_name_that_would_not_parse" {
  command = plan
  variables {
    components = { "ca-dence" = { kv = true } }
  }
  expect_failures = [var.components]
}

run "refuses_a_shortened_environment" {
  command = plan
  variables {
    environment = "prod"
  }
  expect_failures = [var.environment]
}
