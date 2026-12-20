# CAD-0005: production's host record (D-368) and Fermata's Turnstile widget
# (FU-497); OVT-0007: Overture's widget for the chat. Mock provider; plan only.
mock_provider "cloudflare" {}

override_module {
  target = module.zone_facts
  outputs = {
    facts   = {}
    zone_id = "zone"
  }
}

variables {
  account_id             = format("%032d", 1)
  zone_id                = format("%032d", 2)
  state_passphrase       = "a-test-passphrase-that-is-long-enough"
  host                   = "polyphony.example.com"
  cadence_mcp_rate_limit = 100
}

run "owns_the_host_record_proxied_to_the_discard_address" {
  command = plan
  assert {
    condition     = module.dns.hostnames == { host = "polyphony.example.com" }
    error_message = "the production root owns exactly the host's record (D-368)"
  }
}

run "makes_fermatas_widget_on_the_host_only" {
  command = plan
  assert {
    condition     = module.fermata_turnstile.name == "polyphony-fermata-production"
    error_message = "the widget is polyphony-fermata-production (D-46)"
  }
  assert {
    condition     = issensitive(output.fermata_turnstile_secret)
    error_message = "the widget's secret is a sensitive output"
  }
}

run "makes_overtures_widget_for_the_chat" {
  command = plan
  assert {
    condition     = module.overture_turnstile.name == "polyphony-overture-production"
    error_message = "the chat's widget is polyphony-overture-production (D-46)"
  }
  assert {
    condition     = issensitive(output.overture_turnstile_secret)
    error_message = "the chat widget's secret is a sensitive output"
  }
}
