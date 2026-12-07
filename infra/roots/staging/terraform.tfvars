environment     = "staging"
host            = "staging.stephengilboy.com"
production_host = "stephengilboy.com"
storage         = {}

# Access service tokens (INFRA-0005). Edited by
# development/scripts/infra/access-rotate.sh through a PR, never by hand.
access_expiry_warning_days = 30
access_disabled_tokens     = []

access_secret_versions = {}

access_previous_secret_expires_at = {}

access_generations = {
  ci     = 0
  owner  = 0
  canary = 0
}
