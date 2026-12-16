// AWS Signature Version 4 on Web Crypto only (no AWS SDK, no dependency; runs in Deno and Node). Used by kms.ts.
// Reference: https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html [V: read 2026-12-16]
//   canonical request = METHOD \n URI \n QUERY \n CANONICAL_HEADERS \n SIGNED_HEADERS \n HEX(SHA256(payload))
//   string to sign    = "AWS4-HMAC-SHA256" \n amzDate \n scope \n HEX(SHA256(canonical request))
//   signing key       = HMAC(HMAC(HMAC(HMAC("AWS4"+secret, date), region), service), "aws4_request")
// Unit tests (aws-sigv4.test.ts) pin two published vectors: the AWS Signature V4 test suite case "get-vanilla" and the IAM ListUsers
// worked example. [U] I could not re-download the suite files in this build (the awslabs repository URL answered 404); the expected
// values in the tests are the published ones from memory, and a match of a 256-bit signature cannot be a coincidence, so a passing test
// is the verification. If AWS ever changes them, the test fails closed.
//
// Nothing here logs. A secret never leaves this module except as an HMAC.

const enc = new TextEncoder();

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string | undefined;
}

export interface SignInput {
  method: string;
  url: string; // absolute https URL
  headers: Record<string, string>; // must not contain authorization / x-amz-date / host (added here)
  body: string;
  region: string;
  service: string;
  credentials: AwsCredentials;
  now: Date;
}

function hex(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += b.toString(16).padStart(2, "0");
  return s;
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function hmac(key: Uint8Array | ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}

/** RFC 3986 unreserved characters stay, everything else is %XX with upper-case hex; space is %20 (never +). */
export function uriEncode(s: string): string {
  let out = "";
  for (const byte of enc.encode(s)) {
    const c = String.fromCharCode(byte);
    out += /[A-Za-z0-9\-._~]/.test(c) ? c : "%" + byte.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

export function amzDate(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

/** Returns the request headers to send: the given ones plus host, x-amz-date, x-amz-security-token (if any) and authorization. */
export async function signRequest(input: SignInput): Promise<Record<string, string>> {
  const url = new URL(input.url);
  const date = amzDate(input.now);
  const day = date.slice(0, 8);

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers)) headers[k.toLowerCase()] = v;
  headers.host = url.host;
  headers["x-amz-date"] = date;
  if (input.credentials.sessionToken)
    headers["x-amz-security-token"] = input.credentials.sessionToken;

  const names = Object.keys(headers).sort();
  const canonicalHeaders = names
    .map((n) => `${n}:${headers[n]!.trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const signedHeaders = names.join(";");

  // Non-S3 services encode the (already encoded) path a second time; segments are kept apart by "/".
  const canonicalUri = (url.pathname || "/")
    .split("/")
    .map((seg) => uriEncode(seg))
    .join("/");
  const pairs: [string, string][] = [];
  url.searchParams.forEach((v, k) => pairs.push([uriEncode(k), uriEncode(v)]));
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  const canonicalQuery = pairs.map(([k, v]) => `${k}=${v}`).join("&");

  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    await sha256Hex(input.body),
  ].join("\n");

  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", date, scope, await sha256Hex(canonicalRequest)].join(
    "\n",
  );

  const kDate = await hmac(enc.encode("AWS4" + input.credentials.secretAccessKey), day);
  const kRegion = await hmac(kDate, input.region);
  const kService = await hmac(kRegion, input.service);
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));

  headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}
