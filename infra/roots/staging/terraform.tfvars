environment = "staging"
storage = {
  tonic   = { kv = true }
  fermata = { d1 = true, kv = true }
  fugue   = { d1 = true, r2 = true, queue = true }
  # Repertoire's Lessons, Proposals and curation log (REP-0007, REP-0010).
  repertoire = { d1 = true }
}

# Access service tokens (INFRA-0005). Edited by
# development/scripts/infra/access-rotate.sh through a PR, never by hand.
access_expiry_warning_days       = 30
access_agent_expiry_warning_days = 7
access_disabled_tokens           = []

access_secret_versions = {}

access_previous_secret_expires_at = {}

access_generations = {
  ci     = 1
  owner  = 1
  agent  = 1
  canary = 1
}
