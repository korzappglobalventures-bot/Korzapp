#!/usr/bin/env node
// DEV ONLY helper: print the current TOTP code for a base32 secret (the one the admin enrol screen shows).
//   node scripts/totp.mjs <base32-secret> [--watch]
import { base32Decode, totp } from "./totp-core.mjs";

const args = process.argv.slice(2);
const watch = args.includes("--watch");
const secretArg = args.filter((a) => !a.startsWith("--")).join("");
if (!secretArg) {
  console.error("usage: node scripts/totp.mjs <base32-secret> [--watch]");
  process.exit(2);
}
const secret = base32Decode(secretArg);

function show() {
  const now = Math.floor(Date.now() / 1000);
  console.log(`${totp(secret, now)}  (${30 - (now % 30)}s remaining)`);
}

show();
if (watch) {
  const tick = () => {
    show();
    setTimeout(tick, (30 - (Math.floor(Date.now() / 1000) % 30)) * 1000);
  };
  setTimeout(tick, (30 - (Math.floor(Date.now() / 1000) % 30)) * 1000);
}
