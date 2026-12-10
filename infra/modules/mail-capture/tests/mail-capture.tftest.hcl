# INFRA-0007 (D-280): one literal rule to the staging capture Worker, only
# once the Worker exists; never anywhere but staging. Mock provider; plan only.
mock_provider "cloudflare" {}

variables {
  zone_id         = format("%032d", 2)
  component       = "mailcapture"
  environment     = "staging"
  host            = "staging.example.test"
  local_part      = "capture"
  worker_name     = "polyphony-mail-capture-staging"
  worker_deployed = true
}

run "hands_the_capture_address_to_the_capture_worker_once_it_exists" {
  command = plan

  assert {
    condition     = length(cloudflare_email_routing_rule.capture) == 1
    error_message = "one rule once the Worker exists"
  }
  assert {
    condition     = length(cloudflare_email_routing_rule.capture[0].matchers) == 1 && cloudflare_email_routing_rule.capture[0].matchers[0].type == "literal" && cloudflare_email_routing_rule.capture[0].matchers[0].field == "to" && cloudflare_email_routing_rule.capture[0].matchers[0].value == format("%s@%s", "capture", "staging.example.test")
    error_message = "one literal matcher on the exact capture address (no catch-all)"
  }
  assert {
    condition     = length(cloudflare_email_routing_rule.capture[0].actions) == 1 && cloudflare_email_routing_rule.capture[0].actions[0].type == "worker" && length(cloudflare_email_routing_rule.capture[0].actions[0].value) == 1 && contains(cloudflare_email_routing_rule.capture[0].actions[0].value, "polyphony-mail-capture-staging")
    error_message = "one worker action to the staging capture Worker (no forward)"
  }
  assert {
    condition     = cloudflare_email_routing_rule.capture[0].name == "polyphony-mailcapture-staging" && output.rules == 1
    error_message = "named for its component and environment"
  }
}

run "makes_no_rule_before_the_worker_exists" {
  command = plan
  variables {
    worker_deployed = false
  }
  assert {
    condition     = length(cloudflare_email_routing_rule.capture) == 0 && output.rules == 0
    error_message = "no rule until the Worker is deployed (FU-531)"
  }
}

run "security_refuses_production" {
  command = plan
  variables {
    environment = "production"
  }
  expect_failures = [var.environment]
}

run "security_refuses_any_other_worker" {
  command = plan
  variables {
    worker_name = "polyphony-mail-capture-production"
  }
  expect_failures = [var.worker_name]
}

run "security_refuses_a_subaddress_or_dotted_local_part" {
  command = plan
  variables {
    local_part = "capture+x"
  }
  expect_failures = [var.local_part]
}
