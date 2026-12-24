environment = "staging"
storage = {
  tonic = { kv = true }
  # Its bucket is the safety log, whose entries go after 90 days (OPS-0005, D-398).
  fermata = { d1 = true, kv = true, r2 = true, keep = { delete_days = 90 } }
  fugue   = { d1 = true, r2 = true, queue = true }
  # The home Page's last good answer (OVT-0011, D-402).
  overture = { kv = true }
  # Repertoire's Lessons, Proposals and curation log (REP-0007, REP-0010).
  repertoire = { d1 = true }
  # Sealed copies (OPS-0005, D-396): locked for a day, gone after 90.
  backup = { r2 = true, keep = { lock_days = 1, delete_days = 90 } }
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
