import {
  FLUX402_HEADERS,
  parseVoucherHeaders,
  verifyVoucher,
} from "@flux402/sdk";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import type { FluxStore } from "../db.js";

export function createFlux402Middleware(store: FluxStore, config: AppConfig) {
  return async function flux402Guard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const endpoint = request.url.split("?")[0];
    const params = request.params as { providerId?: string } | undefined;
    const provider = params?.providerId
      ? store.getProviderById(Number(params.providerId))
      : store.getProviderByEndpoint(endpoint);
    if (!provider || !provider.active) {
      return reply.code(404).send({ error: "Metered provider not found or inactive" });
    }

    const price = BigInt(provider.price_per_call);
    const voucher = parseVoucherHeaders(request.headers);

    if (!voucher) {
      return reply
        .code(402)
        .header(FLUX402_HEADERS.PRICE, provider.price_per_call)
        .header(FLUX402_HEADERS.DOMAIN_ID, config.domainId)
        .header(FLUX402_HEADERS.PROVIDER, provider.payout)
        .send({
          error: "payment_required",
          protocol: "flux402/v1",
          endpoint,
          priceStroops: provider.price_per_call,
          domainId: config.domainId,
          provider: provider.payout,
          message:
            "Attach X-Flux402-Vault-Id, X-Flux402-Amount, X-Flux402-Nonce, X-Flux402-Expires, and X-Flux402-Signature headers.",
        });
    }

    const vaultId = Number(voucher.vaultId);
    const vault = Number.isInteger(vaultId) ? store.getVault(vaultId) : undefined;
    if (!vault) {
      return reply.code(404).send({ error: "Vault not found" });
    }
    if (vault.status !== "Active") {
      return reply.code(402).send({ error: `Vault is ${vault.status}, cannot meter calls` });
    }

    const expiresAt = Number(voucher.expiresAt);
    const nowSec = Math.floor(Date.now() / 1000);
    if (expiresAt > 0 && nowSec > expiresAt) {
      return reply.code(402).send({ error: "Voucher expired" });
    }

    const nonce = Number(voucher.nonce);
    if (!Number.isInteger(nonce) || nonce <= vault.last_nonce) {
      return reply.code(409).send({
        error: "stale_nonce",
        message: `Nonce ${nonce} must be greater than last accepted nonce ${vault.last_nonce}`,
      });
    }

    const effectiveVoucher = {
      ...voucher,
      domainId: voucher.domainId || config.domainId,
    };

    const sigValid = await verifyVoucher(effectiveVoucher, vault.signer_pubkey);
    if (!sigValid) {
      return reply.code(401).send({ error: "Invalid Ed25519 voucher signature" });
    }

    const cumulative = BigInt(voucher.cumulativeAmount);
    const prevPending = BigInt(vault.pending_cumulative);
    const delta = cumulative - prevPending;

    if (delta < price) {
      return reply.code(402).send({
        error: "insufficient_voucher_delta",
        required: price.toString(),
        got: delta.toString(),
      });
    }

    const deposited = BigInt(vault.deposited);
    const maxSpend = BigInt(vault.max_spend);
    const ceiling = deposited < maxSpend ? deposited : maxSpend;
    if (cumulative > ceiling) {
      return reply.code(402).send({
        error: "vault_cap_exceeded",
        cumulative: cumulative.toString(),
        ceiling: ceiling.toString(),
      });
    }

    store.recordAcceptedVoucher({
      vaultId: vault.id,
      cumulativeAmount: cumulative.toString(),
      deltaAmount: delta.toString(),
      nonce,
      expiresAt,
      signature: voucher.signature,
      endpoint,
    });

    const remaining = ceiling - cumulative;
    reply
      .header(FLUX402_HEADERS.RECEIPT_NONCE, String(nonce))
      .header(FLUX402_HEADERS.REMAINING, remaining.toString());
  };
}
