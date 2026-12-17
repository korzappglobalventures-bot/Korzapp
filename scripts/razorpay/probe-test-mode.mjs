// Razorpay TEST-MODE probe (docs/RAZORPAY-PLAN.md, K1 questions Q5, Q14, Q34, Q35). Run by hand, once, after the owner has put test keys in
// the environment:   RAZORPAY_KEY_ID=rzp_test_... RAZORPAY_KEY_SECRET=... node scripts/razorpay/probe-test-mode.mjs
// Safety: refuses any key that is not rzp_test_; creates only test-mode orders of 100 paise (1 rupee); never prints, stores or sends the key
// or secret anywhere but the Authorization header of api.razorpay.com. No dependency. Output is a table plus JSON on stdout (no secrets in it).
// What it answers (each result is evidence for the plan's [U] items, to be copied into docs/RAZORPAY-PLAN.md by a person):
//   P1 receipt of 40 characters is accepted, 41 is refused (the D1 rule)
//   P2 a second order with the same receipt: accepted or refused, and with what error (the D1 recovery path)
//   P3 GET /v1/orders?receipt= finds the order (the D1 recovery path)
//   P4 the order object: which fields exist (status, attempts, expires? notes echo)  (Q34, Q35)
//   P5 an order with transfers[] and on_hold on an unknown linked account: the error text tells whether Route answers in test mode (Q5)
const keyId = process.env.RAZORPAY_KEY_ID ?? "";
const keySecret = process.env.RAZORPAY_KEY_SECRET ?? "";
if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !keySecret) {
  console.error(
    "Refusing to run: set RAZORPAY_KEY_ID (rzp_test_...) and RAZORPAY_KEY_SECRET in the environment. No live keys, ever.",
  );
  process.exit(2);
}
const auth = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
const BASE = "https://api.razorpay.com";

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}
const err = (r) =>
  r.json && r.json.error ? `${r.json.error.code ?? ""}: ${r.json.error.description ?? ""}` : "";
const hex = (n) =>
  [...crypto.getRandomValues(new Uint8Array(n))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const out = [];
const rec = (id, what, result) => {
  out.push({ id, what, ...result });
  console.log(`${id}  ${what}  ->  ${result.verdict}`);
};

const r40 = "p" + hex(19) + "x"; // 1 + 38 + 1 = 40 characters
const r41 = r40 + "y"; // 41 characters
const a = await call("POST", "/v1/orders", {
  amount: 100,
  currency: "INR",
  receipt: r40,
  notes: { probe: "p1" },
});
rec("P1a", "receipt of 40 characters", {
  verdict: a.status === 200 ? "accepted" : `refused ${a.status} ${err(a)}`,
});
const b = await call("POST", "/v1/orders", { amount: 100, currency: "INR", receipt: r41 });
rec("P1b", "receipt of 41 characters", {
  verdict:
    b.status === 200 ? "accepted (limit is higher than 40)" : `refused ${b.status} ${err(b)}`,
});
const c = await call("POST", "/v1/orders", { amount: 100, currency: "INR", receipt: r40 });
rec("P2", "second order, same receipt", {
  verdict:
    c.status === 200
      ? `accepted, a different order id: ${c.json?.id !== a.json?.id}`
      : `refused ${c.status} ${err(c)}`,
});
const d = await call("GET", `/v1/orders?receipt=${encodeURIComponent(r40)}`);
rec("P3", "GET /v1/orders?receipt=", {
  verdict:
    d.status === 200
      ? `found ${d.json?.count ?? d.json?.items?.length ?? "?"} order(s)`
      : `refused ${d.status} ${err(d)}`,
});
const e = a.json?.id ? await call("GET", `/v1/orders/${a.json.id}`) : { status: 0, json: null };
rec("P4", "order object fields", {
  verdict: e.json
    ? `fields: ${Object.keys(e.json).sort().join(",")}; notes echo: ${JSON.stringify(e.json.notes ?? null)}`
    : "no order to fetch",
});
const f = await call("POST", "/v1/orders", {
  amount: 100,
  currency: "INR",
  receipt: "p" + hex(18) + "z",
  transfers: [{ account: "acc_ProbeDoesNotExist", amount: 100, currency: "INR", on_hold: true }],
});
rec("P5", "order with transfers[] on_hold, unknown account (Route in test mode?)", {
  verdict: `${f.status} ${err(f) || "accepted"}`,
});

console.log("\nJSON:\n" + JSON.stringify(out, null, 2));
