environment = "production"
storage = {
  tonic   = { kv = true }
  fermata = { d1 = true, kv = true }
  fugue   = { d1 = true, r2 = true, queue = true }
  # Repertoire's Lessons, Proposals and curation log (REP-0007, REP-0010).
  repertoire = { d1 = true }
}
