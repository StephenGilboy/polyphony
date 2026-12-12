environment = "staging"
storage = {
  tonic   = { kv = true }
  fermata = { d1 = true, kv = true }
}

# Access service tokens (INFRA-0005). Edited by
# development/scripts/infra/access-rotate.sh through a PR, never by hand.
access_expiry_warning_days       = 30
access_agent_expiry_warning_days = 7
access_disabled_tokens           = []

access_secret_versions = {
  ci    = 2
  owner = 2
  agent = 2
}

access_previous_secret_expires_at = {}

access_generations = {
  ci     = 0
  owner  = 0
  agent  = 0
  canary = 1
}
