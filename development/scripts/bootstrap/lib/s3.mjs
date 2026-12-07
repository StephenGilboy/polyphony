// A minimal S3 client for R2 (INFRA-0004's bootstrap): AWS Signature V4
// (pinned to AWS's published example in the bootstrap suite) and the three
// probes INFRA-0002's state bootstrap needs. Node built-ins only.
import { createHash, createHmac } from "node:crypto";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const hmac = (k, d) => createHmac("sha256", k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The headers that sign one request (service s3). */
export function signV4({ method, url, headers = {}, region, accessKeyId, secretAccessKey, date = new Date(), body = "" }) {
  const u = new URL(url);
  const amzDate = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const payload = sha256(body);
  const h = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: u.host, "x-amz-content-sha256": payload, "x-amz-date": amzDate };
  const signed = Object.keys(h).sort();
  const path = u.pathname.split("/").map((s) => enc(decodeURIComponent(s))).join("/");
  const query = [...u.searchParams.entries()].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [method, path, query, signed.map((k) => `${k}:${h[k]}\n`).join(""), signed.join(";"), payload].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${signed.join(";")},Signature=${signature}` };
}

/** INFRA-0002's s3 interface for state-bootstrap.mjs, against an R2 endpoint. */
export function r2Client({ endpoint, fetchImpl = globalThis.fetch }) {
  const req = async (creds, method, path, body = "") => {
    const url = `${endpoint.replace(/\/$/, "")}${path}`;
    const headers = signV4({ method, url, region: "auto", accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey, body });
    delete headers.host;
    const res = await fetchImpl(url, { method, headers, body: method === "PUT" ? body : undefined });
    return res.status;
  };
  return {
    async canRead(creds, bucket) {
      return (await req(creds, "GET", `/${bucket}?list-type=2&max-keys=1`)) === 200;
    },
    async canWrite(creds, bucket) {
      const key = `/${bucket}/polyphony-bootstrap-probe`;
      if ((await req(creds, "PUT", key, "probe")) !== 200) return false;
      await req(creds, "DELETE", key);
      return true;
    },
    async hasObject(creds, bucket, key) {
      return (await req(creds, "HEAD", `/${bucket}/${key}`)) === 200;
    },
  };
}
