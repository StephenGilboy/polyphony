mock_provider "cloudflare" {}

variables {
  zone_id           = format("%032d", 2)
  environment       = "staging"
  sending_subdomain = "staging.example.test"
}

run "sends_from_the_subdomain_it_is_given_and_routes_nothing_by_default" {
  command = plan

  assert {
    condition     = cloudflare_email_sending_subdomain.this.name == "staging.example.test"
    error_message = "sending subdomain"
  }
  assert {
    condition     = length(cloudflare_email_routing_dns.this) == 0
    error_message = "no routing unless asked"
  }
}

run "routes_a_capture_subdomain_when_asked" {
  command = plan
  variables {
    routing_subdomain = "staging.example.test"
  }
  assert {
    condition     = length(cloudflare_email_routing_dns.this) == 1
    error_message = "routing DNS for the capture subdomain"
  }
}
