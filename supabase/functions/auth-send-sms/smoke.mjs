// Smoke test for a DEPLOYED auth-send-sms. Run it yourself: it reads the hook secret from the
// environment, so the secret never has to be pasted into a chat. Prints statuses only, never the
// secret or a signature.
//
//   SEND_SMS_HOOK_SECRET='v1,whsec_...' AUTH_SEND_SMS_URL='https://<ref>.supabase.co/functions/v1/auth-send-sms' \
//     node supabase/functions/auth-send-sms/smoke.mjs             # negative checks, safe in any mode
//     node supabase/functions/auth-send-sms/smoke.mjs --positive   # also sends one signed request
//
// --positive causes a real provider call. In sandbox mode that only writes a log line; in msg91
// mode it would send an SMS, so do not use it there.

import { createHmac, randomUUID } from "node:crypto";

const url = process.env.AUTH_SEND_SMS_URL;
const secret = process.env.SEND_SMS_HOOK_SECRET?.split("|")[0]?.trim();
const positive = process.argv.includes("--positive");

if (!url || !secret) {
  console.error("Set AUTH_SEND_SMS_URL and SEND_SMS_HOOK_SECRET.");
  process.exit(2);
}

const key = Buffer.from(secret.replace(/^v1,whsec_|^whsec_/, ""), "base64");
const body = JSON.stringify({
  user: { id: randomUUID(), phone: "+919999900001" },
  sms: { otp: "123456" },
});

function signedHeaders(rawBody, { stale = false, wrongKey = false } = {}) {
  const id = `msg_${randomUUID()}`;
  const ts = Math.floor(Date.now() / 1000) - (stale ? 3600 : 0);
  const sig = createHmac("sha256", wrongKey ? Buffer.from("wrong-key-wrong-key-wrong-key-00") : key)
    .update(`${id}.${ts}.${rawBody}`)
    .digest("base64");
  return {
    "content-type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": String(ts),
    "webhook-signature": `v1,${sig}`,
  };
}

async function post(label, headers, rawBody, expect) {
  const res = await fetch(url, { method: "POST", headers, body: rawBody });
  const text = await res.text();
  const ok = expect.includes(res.status);
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${label}: HTTP ${res.status} (expected ${expect.join("/")})`,
  );
  if (!ok) console.log(`      body: ${text.slice(0, 200)}`);
  return ok;
}

const results = [
  await post("unsigned request is refused", { "content-type": "application/json" }, body, [401]),
  await post(
    "wrong-secret signature is refused",
    signedHeaders(body, { wrongKey: true }),
    body,
    [401],
  ),
  await post("stale timestamp is refused", signedHeaders(body, { stale: true }), body, [401]),
  await post(
    "tampered body is refused",
    signedHeaders(body),
    body.replace("123456", "654321"),
    [401],
  ),
];

if (positive) {
  results.push(await post("signed request is accepted", signedHeaders(body), body, [200]));
} else {
  console.log("SKIP  signed request (pass --positive to run it)");
}

process.exit(results.every(Boolean) ? 0 : 1);
