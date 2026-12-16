// The SANDBOX provider: logs a masked recipient and the template key, sends nothing, and can be told to fail so retry, dead-letter and fallback
// can be tested. It is the notification counterpart of the dev-only mock payment provider. real = false, so it never marks a legal copy as sent.
import { logger } from "../../core/logger.js";
import {
  maskRecipient,
  type ProviderAdapter,
  type SendInput,
  type SendResult,
} from "./provider.js";

export type SandboxFailMode = "none" | "transient" | "permanent";

export interface SandboxOptions {
  failMode?: SandboxFailMode;
  /** Fail only for these channels (e.g. ["whatsapp"] to prove the SMS fallback). Empty or unset = every channel. */
  failChannels?: string[];
  log?: { info(o: object, m: string): void };
}

export class SandboxProvider implements ProviderAdapter {
  readonly name = "sandbox";
  readonly real = false;
  private readonly sent = new Map<string, string>();
  private counter = 0;
  failMode: SandboxFailMode;
  failChannels: string[];
  private readonly log: { info(o: object, m: string): void };

  constructor(opts: SandboxOptions = {}) {
    this.failMode = opts.failMode ?? "none";
    this.failChannels = opts.failChannels ?? [];
    this.log = opts.log ?? logger;
  }

  async send(input: SendInput): Promise<SendResult> {
    const failing =
      this.failMode !== "none" &&
      (this.failChannels.length === 0 || this.failChannels.includes(input.channel));
    if (failing) {
      this.log.info(
        {
          provider: this.name,
          jobId: input.jobId,
          channel: input.channel,
          template: input.templateKey,
          mode: this.failMode,
        },
        "notification sandbox: simulated failure",
      );
      return {
        ok: false,
        retryable: this.failMode === "transient",
        code: this.failMode === "transient" ? "sandbox_transient" : "sandbox_permanent",
      };
    }
    // the same idempotency key returns the same message id, like a vendor that honours it
    let id = this.sent.get(input.idempotencyKey);
    if (!id) {
      id = `sbx-${input.jobId}-${++this.counter}`;
      this.sent.set(input.idempotencyKey, id);
    }
    // no body, no raw recipient: a masked recipient, the template key and the text length are enough to follow a message
    this.log.info(
      {
        provider: this.name,
        jobId: input.jobId,
        channel: input.channel,
        to: maskRecipient(input.recipientKind, input.to),
        template: input.templateKey,
        locale: input.locale,
        textLength: input.text.length,
      },
      "notification sandbox: would send",
    );
    return { ok: true, providerMessageId: id, costMicroInr: 0 };
  }
}
