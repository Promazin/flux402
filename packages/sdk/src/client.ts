import { buildVoucherHeaders, parsePaymentRequiredHeaders } from "./headers.js";
import type { Flux402ClientOptions, SignedVoucher } from "./types.js";
import { signVoucher } from "./voucher.js";

/**
 * HTTP client for AI agents and applications that transparently handles
 * HTTP 402 Payment Required responses by signing cumulative Ed25519 vouchers.
 */
export class Flux402Client {
  private readonly vaultId: bigint;
  private readonly domainId: string;
  private readonly privateKeyHex: string;
  private readonly maxSpend?: bigint;
  private readonly ttlSeconds: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onPayment?: Flux402ClientOptions["onPayment"];

  private cumulativeAmount: bigint;
  private nonce: bigint;

  constructor(options: Flux402ClientOptions) {
    this.vaultId = BigInt(options.vaultId);
    this.domainId = options.domainId;
    this.privateKeyHex = options.privateKeyHex;
    this.cumulativeAmount = BigInt(options.initialCumulativeAmount ?? 0);
    this.nonce = BigInt(options.initialNonce ?? 0);
    this.maxSpend = options.maxSpend !== undefined ? BigInt(options.maxSpend) : undefined;
    this.ttlSeconds = options.ttlSeconds ?? 300;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onPayment = options.onPayment;
  }

  get state(): { cumulativeAmount: bigint; nonce: bigint } {
    return {
      cumulativeAmount: this.cumulativeAmount,
      nonce: this.nonce,
    };
  }

  async fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const initialRes = await this.fetchImpl(input, init);
    if (initialRes.status !== 402) {
      return initialRes;
    }

    const req = parsePaymentRequiredHeaders(initialRes.headers);
    if (!req) {
      throw new Error("Received HTTP 402 without Flux402 payment headers");
    }

    const nextAmount = this.cumulativeAmount + req.price;
    if (this.maxSpend !== undefined && nextAmount > this.maxSpend) {
      throw new Error(
        `Flux402 spend cap exceeded: next=${nextAmount.toString()} > maxSpend=${this.maxSpend.toString()}`,
      );
    }

    const nextNonce = this.nonce + 1n;
    const expiresAt =
      this.ttlSeconds > 0
        ? BigInt(Math.floor(Date.now() / 1000) + this.ttlSeconds)
        : 0n;

    const voucher: SignedVoucher = await signVoucher(
      {
        domainId: req.domainId || this.domainId,
        vaultId: this.vaultId,
        cumulativeAmount: nextAmount,
        nonce: nextNonce,
        expiresAt,
      },
      this.privateKeyHex,
    );

    this.cumulativeAmount = nextAmount;
    this.nonce = nextNonce;

    this.onPayment?.({
      url: typeof input === "string" ? input : input.toString(),
      price: req.price,
      cumulativeAmount: nextAmount,
      nonce: nextNonce,
      voucher,
    });

    const headers = new Headers(init.headers);
    const voucherHeaders = buildVoucherHeaders(voucher);
    for (const [k, v] of Object.entries(voucherHeaders)) {
      headers.set(k, v);
    }

    return this.fetchImpl(input, {
      ...init,
      headers,
    });
  }
}
