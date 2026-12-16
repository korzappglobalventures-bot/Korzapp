import { describe, expect, it } from "vitest";
import { signRequest, uriEncode } from "./aws-sigv4.ts";

// The documentation credentials AWS publishes for its signing examples (not secrets).
const CREDS = {
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};

describe("SigV4", () => {
  it("matches the AWS test-suite case get-vanilla", async () => {
    const h = await signRequest({
      method: "GET",
      url: "https://example.amazonaws.com/",
      headers: {},
      body: "",
      region: "us-east-1",
      service: "service",
      credentials: CREDS,
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(h.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  it("matches the AWS IAM ListUsers worked example (signed content-type, host, x-amz-date)", async () => {
    const h = await signRequest({
      method: "GET",
      url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: "",
      region: "us-east-1",
      service: "iam",
      credentials: CREDS,
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(h.authorization).toContain("SignedHeaders=content-type;host;x-amz-date");
    expect(h.authorization).toContain(
      "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
    );
  });

  it("adds and signs the session token header", async () => {
    const h = await signRequest({
      method: "POST",
      url: "https://kms.ap-south-1.amazonaws.com/",
      headers: { "content-type": "application/x-amz-json-1.1" },
      body: "{}",
      region: "ap-south-1",
      service: "kms",
      credentials: { ...CREDS, sessionToken: "tok" },
      now: new Date("2026-12-16T00:00:00Z"),
    });
    expect(h["x-amz-security-token"]).toBe("tok");
    expect(h.authorization).toContain("x-amz-security-token");
    expect(h["x-amz-date"]).toBe("20261216T000000Z");
  });

  it("encodes per RFC 3986", () => {
    expect(uriEncode("a b/c~d-e_f.g")).toBe("a%20b%2Fc~d-e_f.g");
    expect(uriEncode("é")).toBe("%C3%A9");
  });

  it("never puts the secret in the output", async () => {
    const h = await signRequest({
      method: "GET",
      url: "https://example.amazonaws.com/",
      headers: {},
      body: "",
      region: "us-east-1",
      service: "service",
      credentials: CREDS,
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(JSON.stringify(h)).not.toContain(CREDS.secretAccessKey);
  });
});
