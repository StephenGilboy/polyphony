# FU-635 (D-365): the zone's one rate limiting rule counts requests to
# Cadence's MCP path per address and blocks an address over the limit for
# the period, before any Worker runs. The limit is deploy config
# (TF_VAR_cadence_mcp_rate_limit); these values are synthetic. Mock
# provider; plan only.
mock_provider "cloudflare" {}

variables {
  zone_id             = format("%032d", 2)
  component           = "cadence"
  environment         = "production"
  path                = "/mcp"
  requests_per_period = 7
}

run "declares_the_zone_rate_limiting_entry_point" {
  command = plan
  assert {
    condition     = cloudflare_ruleset.this.kind == "zone" && cloudflare_ruleset.this.phase == "http_ratelimit"
    error_message = "the module declares the zone's http_ratelimit entry point ruleset (D-365)"
  }
  assert {
    condition     = cloudflare_ruleset.this.name == "polyphony-cadence-production"
    error_message = "named polyphony-<component>-<environment> (D-46)"
  }
  assert {
    condition     = length(cloudflare_ruleset.this.rules) == 1
    error_message = "exactly one rule: the free plan allows one (D-365)"
  }
}

run "the_rule_counts_the_path_per_address_and_blocks" {
  command = plan
  assert {
    condition     = cloudflare_ruleset.this.rules[0].expression == "(http.request.uri.path eq \"/mcp\")"
    error_message = "the rule matches the path only (the free plan's one usable field besides verified bots)"
  }
  assert {
    condition     = cloudflare_ruleset.this.rules[0].action == "block" && cloudflare_ruleset.this.rules[0].enabled
    error_message = "an address over the limit is blocked"
  }
  assert {
    condition     = toset(cloudflare_ruleset.this.rules[0].ratelimit.characteristics) == toset(["ip.src", "cf.colo.id"])
    error_message = "counted per address and data centre"
  }
  assert {
    condition     = cloudflare_ruleset.this.rules[0].ratelimit.period == 10 && cloudflare_ruleset.this.rules[0].ratelimit.mitigation_timeout == 10
    error_message = "a 10 second window and block, which every plan allows"
  }
  assert {
    condition     = cloudflare_ruleset.this.rules[0].ratelimit.requests_per_period == 7
    error_message = "the limit is the module's input"
  }
}

run "refuses_a_limit_below_one" {
  command = plan
  variables {
    requests_per_period = 0
  }
  expect_failures = [var.requests_per_period]
}

run "refuses_a_fractional_limit" {
  command = plan
  variables {
    requests_per_period = 2.5
  }
  expect_failures = [var.requests_per_period]
}

run "refuses_a_path_with_a_quote" {
  command = plan
  variables {
    path = "/mcp\" or true or \""
  }
  expect_failures = [var.path]
}
