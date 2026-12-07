mock_provider "cloudflare" {
  mock_data "cloudflare_zone_setting" {
    defaults = { value = "off" }
  }
  mock_data "cloudflare_url_normalization_settings" {
    defaults = { type = "cloudflare", scope = "incoming" }
  }
  mock_data "cloudflare_rulesets" {
    defaults = {
      rulesets = [
        { id = "0000000000000000000000000000000a", kind = "zone", phase = "http_request_transform", name = "t", description = "", last_updated = "", version = "1" },
        { id = "0000000000000000000000000000000b", kind = "zone", phase = "http_request_firewall_custom", name = "waf", description = "", last_updated = "", version = "1" },
      ]
    }
  }
  mock_data "cloudflare_ruleset" {
    defaults = {
      phase = "http_request_transform"
      name  = "t"
      rules = [{ id = "r1", enabled = true, expression = "http.host eq \"other.example.test\"", action = "rewrite", description = "", action_parameters = null, categories = null, exposed_credential_check = null, logging = null, ratelimit = null, ref = "r1" }]
    }
  }
}

variables {
  account_id = format("%032d", 1)
  zone_id    = format("%032d", 2)
  host       = "staging.example.test"
}

run "reads_settings_and_the_rules_in_rewriting_phases_only" {
  command = plan

  assert {
    condition     = output.facts.always_use_https == "off"
    error_message = "Always Use HTTPS is read"
  }
  assert {
    condition     = output.facts.url_normalization.type == "cloudflare"
    error_message = "URL normalization is read"
  }
  assert {
    condition     = length(data.cloudflare_ruleset.zone) == 1 && contains(keys(data.cloudflare_ruleset.zone), "0000000000000000000000000000000a")
    error_message = "only rulesets in transform, redirect and origin phases are read"
  }
  assert {
    condition     = length([for rs in output.facts.rulesets : rs if rs.scope == "zone"]) == 1
    error_message = "the zone's transform ruleset is in the facts"
  }
}

run "refuses_a_host_that_is_not_a_hostname" {
  command = plan
  variables {
    host = "Staging.Example.test/mcp"
  }
  expect_failures = [var.host]
}
