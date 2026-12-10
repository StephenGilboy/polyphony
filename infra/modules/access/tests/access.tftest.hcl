# INFRA-0005 and INFRA-0008 (the agents' token, D-285): staging behind Access, on the mock provider. Ids are fixture
# literals (30 zeros and two hex digits): the provider checks their shape
# even under a mock. Owner and alert addresses are built with format() so
# no address is ever written into the repo (D-06).
mock_provider "cloudflare" {
  mock_resource "cloudflare_zero_trust_access_service_token" {
    defaults = {
      id         = "000000000000000000000000000000c1"
      client_id  = "fixture.access"
      expires_at = "2027-03-01T00:00:00Z"
    }
  }
  mock_resource "cloudflare_zero_trust_access_policy" {
    defaults = {
      id = "000000000000000000000000000000d1"
    }
  }
  mock_resource "cloudflare_zero_trust_access_application" {
    defaults = {
      id  = "000000000000000000000000000000a1"
      aud = "fixture-aud"
    }
  }
  mock_resource "cloudflare_notification_policy" {
    defaults = {
      id = "000000000000000000000000000000e1"
    }
  }
  mock_data "cloudflare_zero_trust_organization" {
    defaults = {
      auth_domain               = "fixture.cloudflareaccess.com"
      strict_service_token_auth = true
    }
  }
  # A full application object has dozens of required fields under a mock;
  # the check over other applications is unit-tested in access.test.mjs.
  mock_data "cloudflare_zero_trust_access_applications" {
    defaults = { result = [] }
  }
  mock_data "cloudflare_zero_trust_access_policies" {
    defaults = { result = [] }
  }
  mock_data "cloudflare_zero_trust_access_groups" {
    defaults = { result = [] }
  }
  mock_data "cloudflare_zero_trust_access_service_tokens" {
    defaults = { result = [] }
  }
}

# Each token its own id, so the policy's set of ids is four, not one.
override_resource {
  target = cloudflare_zero_trust_access_service_token.this["ci"]
  values = { id = "000000000000000000000000000000c1", client_id = "ci.access", expires_at = "2027-03-01T00:00:00Z" }
}
override_resource {
  target = cloudflare_zero_trust_access_service_token.this["owner"]
  values = { id = "000000000000000000000000000000c2", client_id = "owner.access", expires_at = "2027-03-01T00:00:00Z" }
}
override_resource {
  target = cloudflare_zero_trust_access_service_token.this["canary"]
  values = { id = "000000000000000000000000000000c3", client_id = "canary.access", expires_at = "2027-03-01T00:00:00Z" }
}
override_resource {
  target = cloudflare_zero_trust_access_service_token.this["agent"]
  values = { id = "000000000000000000000000000000c4", client_id = "agent.access", expires_at = "2027-02-01T00:00:00Z" }
}
override_resource {
  target = cloudflare_zero_trust_access_policy.owner
  values = { id = "000000000000000000000000000000d1" }
}
override_resource {
  target = cloudflare_zero_trust_access_policy.tokens
  values = { id = "000000000000000000000000000000d2" }
}

variables {
  account_id          = format("%032d", 1)
  environment         = "staging"
  host                = "staging.example.test"
  production_host     = "example.test"
  owner_emails        = [format("%s@%s", "owner", "example.test")]
  alert_emails        = [format("%s@%s", "alerts", "example.test")]
  generations         = { ci = 0, owner = 0, agent = 0, canary = 0 }
  expiry_warning_days = 30
}

run "the_application_covers_the_whole_staging_host_with_managed_oauth_off" {
  command = plan

  assert {
    condition     = cloudflare_zero_trust_access_application.this.name == "polyphony-access-staging"
    error_message = "the application is polyphony-access-staging"
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_application.this.destinations) == 1 && cloudflare_zero_trust_access_application.this.destinations[0].uri == "staging.example.test" && cloudflare_zero_trust_access_application.this.destinations[0].type == "public"
    error_message = "one public destination: the whole staging host, no path"
  }
  assert {
    condition     = cloudflare_zero_trust_access_application.this.type == "self_hosted"
    error_message = "a self-hosted application"
  }
  assert {
    condition     = cloudflare_zero_trust_access_application.this.oauth_configuration == null
    error_message = "Managed OAuth stays off: it would answer Polyphony's OAuth metadata and 401s"
  }
  assert {
    condition     = cloudflare_zero_trust_access_application.this.options_preflight_bypass == null && cloudflare_zero_trust_access_application.this.cors_headers == null
    error_message = "no preflight bypass and no CORS settings"
  }
  assert {
    condition     = cloudflare_zero_trust_access_application.this.app_launcher_visible == false
    error_message = "not shown in the App Launcher"
  }
}

run "the_service_policy_admits_exactly_the_four_tokens_and_requires_the_staging_tag" {
  command = plan

  assert {
    condition     = cloudflare_zero_trust_access_policy.tokens.decision == "non_identity" && cloudflare_zero_trust_access_policy.tokens.name == "polyphony-accesstokens-staging"
    error_message = "the token policy is Service Auth"
  }
  assert {
    condition     = toset([for r in cloudflare_zero_trust_access_policy.tokens.include : r.service_token.token_id]) == toset(["000000000000000000000000000000c1", "000000000000000000000000000000c2", "000000000000000000000000000000c3", "000000000000000000000000000000c4"])
    error_message = "it includes exactly the ci, owner, agent and canary tokens, by id"
  }
  assert {
    condition     = alltrue([for r in cloudflare_zero_trust_access_policy.tokens.include : r.any_valid_service_token == null && r.service_token_tag == null && r.everyone == null])
    error_message = "each include is one token id; never any valid token, a tag alone or everyone"
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_policy.tokens.require) == 1 && one(cloudflare_zero_trust_access_policy.tokens.require).service_token_tag == { key = "environment", value = "staging" }
    error_message = "it requires the tag environment=staging on top of the ids"
  }
  assert {
    condition     = [for p in cloudflare_zero_trust_access_application.this.policies : p.id] == ["000000000000000000000000000000d1", "000000000000000000000000000000d2"]
    error_message = "the application uses the owner policy first, then the token policy, and nothing else"
  }
}

run "the_owner_policy_admits_only_the_configured_identities" {
  command = plan

  assert {
    condition     = cloudflare_zero_trust_access_policy.owner.decision == "allow" && cloudflare_zero_trust_access_policy.owner.session_duration == "24h"
    error_message = "the owner policy is Allow, with an explicit session"
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_policy.owner.include) == 1 && one(cloudflare_zero_trust_access_policy.owner.include).email.email == format("%s@%s", "owner", "example.test")
    error_message = "the owner policy includes the configured identity and nothing else"
  }
}

run "no_policy_bypasses_admits_everyone_or_admits_any_valid_token" {
  command = plan

  assert {
    condition     = contains(["allow", "non_identity"], cloudflare_zero_trust_access_policy.owner.decision) && contains(["allow", "non_identity"], cloudflare_zero_trust_access_policy.tokens.decision)
    error_message = "no bypass decision"
  }
  assert {
    condition     = alltrue([for r in concat(tolist(cloudflare_zero_trust_access_policy.owner.include), tolist(cloudflare_zero_trust_access_policy.tokens.include)) : r.everyone == null && r.any_valid_service_token == null])
    error_message = "no everyone and no any valid service token"
  }
}

run "the_tokens_are_tagged_named_and_expire" {
  command = plan

  assert {
    condition     = alltrue([for k, t in cloudflare_zero_trust_access_service_token.this : t.name == "polyphony-${k}-staging" && t.tags["environment"] == "staging"])
    error_message = "polyphony-<ci|owner|agent|canary>-staging, tagged environment=staging"
  }
  assert {
    condition     = alltrue([for k, t in cloudflare_zero_trust_access_service_token.this : t.duration == "2160h" if k != "agent"])
    error_message = "a finite duration (90 days)"
  }
  assert {
    condition     = cloudflare_zero_trust_access_service_token.this["agent"].duration == "720h"
    error_message = "the agents' token lives 30 days, shorter than the others (D-285)"
  }
  assert {
    condition     = cloudflare_zero_trust_access_service_token.this["canary"].enabled == false && cloudflare_zero_trust_access_service_token.this["ci"].enabled && cloudflare_zero_trust_access_service_token.this["owner"].enabled && cloudflare_zero_trust_access_service_token.this["agent"].enabled
    error_message = "the canary is disabled; ci, owner and agent are enabled"
  }
}

run "a_live_token_can_be_switched_off_without_rotating_it" {
  command = plan
  variables {
    disabled = ["owner"]
  }

  assert {
    condition     = cloudflare_zero_trust_access_service_token.this["owner"].enabled == false && cloudflare_zero_trust_access_service_token.this["ci"].enabled
    error_message = "only the listed token is off"
  }
}

run "the_agents_token_is_switched_off_alone_and_ci_alone_leaves_it_on" {
  command = plan
  variables {
    disabled = ["agent"]
  }

  assert {
    condition     = cloudflare_zero_trust_access_service_token.this["agent"].enabled == false && cloudflare_zero_trust_access_service_token.this["ci"].enabled && cloudflare_zero_trust_access_service_token.this["owner"].enabled
    error_message = "disabling the agents' token leaves CI's and the owner's on"
  }
  assert {
    condition     = length(output.facts.disabled) == 1 && contains(output.facts.disabled, "agent")
    error_message = "the facts carry the disabled list, so the expiry guard reports instead of failing"
  }
}

run "disabling_ci_leaves_the_agents_token_on" {
  command = plan
  variables {
    disabled = ["ci"]
  }

  assert {
    condition     = cloudflare_zero_trust_access_service_token.this["ci"].enabled == false && cloudflare_zero_trust_access_service_token.this["agent"].enabled
    error_message = "revoking CI's token leaves the agents' on (and the reverse above)"
  }
}

run "a_forever_agents_token_is_refused" {
  command = plan
  variables {
    agent_token_duration = "forever"
  }
  expect_failures = [var.agent_token_duration]
}

run "an_agents_token_longer_than_the_others_is_refused" {
  command = plan
  variables {
    agent_token_duration = "2161h"
  }
  expect_failures = [var.agent_token_duration]
}

run "generations_without_the_agents_token_are_refused" {
  command = plan
  variables {
    generations = { ci = 0, owner = 0, canary = 0 }
  }
  expect_failures = [var.generations]
}

run "a_forever_token_is_refused" {
  command = plan
  variables {
    token_duration = "forever"
  }
  expect_failures = [var.token_duration]
}

run "production_is_refused" {
  command = plan
  variables {
    environment = "production"
  }
  expect_failures = [var.environment]
}

run "the_audience_tag_and_team_domain_are_exported" {
  command = plan

  assert {
    condition     = output.aud == "fixture-aud"
    error_message = "the application's audience tag is an output"
  }
  assert {
    condition     = output.team_domain == "https://fixture.cloudflareaccess.com"
    error_message = "the team domain (the JWT issuer) is an output"
  }
  assert {
    condition     = output.strict_service_token_auth == true
    error_message = "strict service token auth is reported"
  }
}

run "only_ci_and_owner_are_output_ci_owner_and_agent_are_alerted_on_and_the_secrets_are_sensitive" {
  command = plan

  assert {
    condition     = toset(keys(output.tokens)) == toset(["ci", "owner"]) && output.tokens["ci"].client_id == "ci.access"
    error_message = "the token metadata output covers ci and owner, not the canary"
  }
  assert {
    condition     = !contains(keys(output.tokens), "agent")
    error_message = "the agents' client id is in no output a deploy or Worker config reads, so nothing can map it to a Subject (D-285)"
  }
  assert {
    condition     = toset(cloudflare_notification_policy.expiry.filters.token_id) == toset(["000000000000000000000000000000c1", "000000000000000000000000000000c2", "000000000000000000000000000000c4"]) && cloudflare_notification_policy.expiry.alert_type == "expiring_service_token_alert"
    error_message = "Cloudflare's expiry alert filters the ci, owner and agent tokens, not the canary"
  }
  assert {
    condition     = cloudflare_notification_policy.expiry.name == "polyphony-accessexpiry-staging"
    error_message = "the alert follows the naming rule"
  }
  assert {
    condition     = issensitive(output.secrets)
    error_message = "the secrets output is sensitive"
  }
}

run "the_drift_facts_carry_every_application_and_the_names_that_are_ours" {
  command = plan

  assert {
    condition     = output.facts.names.application == "polyphony-access-staging" && output.facts.names.tokens["ci"] == "polyphony-ci-staging"
    error_message = "the facts name our application and tokens"
  }
  assert {
    condition     = output.facts.applications == [] && output.facts.tokens == [] && output.facts.tag.value == "staging"
    error_message = "the facts carry the account's applications and tokens as read, and our tag"
  }
  assert {
    condition     = output.facts.expiry_warning_days == 30 && output.facts.agent_expiry_warning_days == 7 && length(output.facts.disabled) == 0 && output.facts.production_host == "example.test" && output.facts.names.tokens["agent"] == "polyphony-agent-staging"
    error_message = "the warning window and production host reach the facts"
  }
}

# What a generation change does to the token (replace, create before
# destroy) is tofu's replace_triggered_by; the static checks pin that each
# token's only trigger is its own generation (static-checks.test.mjs).
run "a_generation_bump_moves_only_that_tokens_trigger" {
  command = plan
  variables {
    generations = { ci = 1, owner = 0, agent = 0, canary = 0 }
  }

  assert {
    condition     = terraform_data.generation["ci"].input == 1 && terraform_data.generation["owner"].input == 0 && terraform_data.generation["agent"].input == 0 && terraform_data.generation["canary"].input == 0
    error_message = "only ci's generation moves"
  }
}
