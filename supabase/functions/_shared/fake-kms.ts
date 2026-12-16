// TEST HELPER ONLY: a fake of the AWS KMS JSON API (Encrypt, Decrypt) behind an injected fetch. No network, no AWS. Not imported by any function.
export interface FakeKmsCall {
  target: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
  url: string;
}

export function createFakeKms(
  opts: { keyId?: string; failWith?: { status: number; type: string } } = {},
) {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const calls: FakeKmsCall[] = [];
  const keyArn =
    opts.keyId ?? "arn:aws:kms:ap-south-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab";
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const aad = (ctx: unknown) =>
    new TextEncoder().encode(
      JSON.stringify(Object.entries((ctx ?? {}) as Record<string, string>).sort()),
    );
  const key = () =>
    crypto.subtle.importKey("raw", master, "AES-GCM", false, ["encrypt", "decrypt"]);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/x-amz-json-1.1" },
    });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>),
    );
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const target = headers["x-amz-target"] ?? "";
    calls.push({ target, body, headers, url: String(input) });
    if (
      !/^AWS4-HMAC-SHA256 Credential=[A-Z0-9]+\/\d{8}\/[a-z0-9-]+\/kms\/aws4_request, SignedHeaders=.*Signature=[0-9a-f]{64}$/.test(
        headers.authorization ?? "",
      )
    )
      return json(403, { __type: "InvalidSignatureException", message: "bad auth" });
    if (opts.failWith)
      return json(opts.failWith.status, {
        __type: opts.failWith.type,
        message: "SECRET-DETAIL-MUST-NOT-LEAK",
      });
    if (target === "TrentService.Encrypt") {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: aad(body.EncryptionContext) as BufferSource },
          await key(),
          unb64(String(body.Plaintext)) as BufferSource,
        ),
      );
      const blob = new Uint8Array(12 + ct.length);
      blob.set(iv);
      blob.set(ct, 12);
      return json(200, {
        CiphertextBlob: b64(blob),
        KeyId: keyArn,
        EncryptionAlgorithm: "SYMMETRIC_DEFAULT",
      });
    }
    if (target === "TrentService.Decrypt") {
      if (body.KeyId !== undefined && body.KeyId !== keyArn)
        return json(400, { __type: "IncorrectKeyException" });
      const blob = unb64(String(body.CiphertextBlob));
      try {
        const pt = new Uint8Array(
          await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: blob.slice(0, 12),
              additionalData: aad(body.EncryptionContext) as BufferSource,
            },
            await key(),
            blob.slice(12),
          ),
        );
        return json(200, { Plaintext: b64(pt), KeyId: keyArn });
      } catch {
        return json(400, { __type: "InvalidCiphertextException" });
      }
    }
    return json(400, { __type: "UnknownOperationException" });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls, keyArn };
}
