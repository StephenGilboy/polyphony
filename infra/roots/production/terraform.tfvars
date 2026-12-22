environment = "production"
storage = {
  tonic   = { kv = true }
  fermata = { d1 = true, kv = true }
  fugue   = { d1 = true, r2 = true, queue = true }
  # Sealed copies (OPS-0005, D-396): locked for 30 days, gone after 90.
  backup = { r2 = true, keep = { lock_days = 30, delete_days = 90 } }
}
