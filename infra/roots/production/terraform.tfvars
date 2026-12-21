environment = "production"
storage = {
  tonic   = { kv = true }
  fermata = { d1 = true, kv = true }
  fugue   = { d1 = true, r2 = true, queue = true }
}
