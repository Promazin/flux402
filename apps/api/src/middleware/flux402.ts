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

    let vaultId: number;
    let nonce: number;
    let expiresAt: number;
    let cumulative: bigint;
    try {
      vaultId = Number(voucher.vaultId);
      nonce = Number(voucher.nonce);
      expiresAt = Number(voucher.expiresAt);
      cumulative = BigInt(voucher.cumulativeAmount);
      if (
        !Number.isInteger(vaultId) ||
        vaultId <= 0 ||
        !Number.isInteger(nonce) ||
        nonce <= 0 ||
        !Number.isInteger(expiresAt) ||
        expiresAt < 0
      ) {
        throw new Error("Invalid integer field");
      }
    } catch {
      return reply.code(400).send({ error: "invalid_voucher_headers" });
    }

    if (
      voucher.domainId &&
      voucher.domainId.toLowerCase() !== config.domainId.toLowerCase()
    ) {
      return reply.code(400).send({
        error: "domain_mismatch",
        expected: config.domainId,
        got: voucher.domainId,
      });
    }

    const vault = store.getVault(vaultId);
    if (!vault) {
      return reply.code(404).send({ error: "Vault not found" });
    }
    if (
      vault.provider_id !== provider.id &&
      vault.provider_address !== provider.payout
    ) {
      return reply.code(403).send({
        error: "provider_mismatch",
        message: `Vault #${vault.id} is bound to provider #${vault.provider_id}, not #${provider.id}`,
      });
    }
    if (vault.status !== "Active") {
      return reply.code(402).send({ error: `Vault is ${vault.status}, cannot meter calls` });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (expiresAt > 0 && nowSec > expiresAt) {
      return reply.code(402).send({ error: "Voucher expired" });
    }

    if (nonce <= vault.last_nonce) {
      return reply.code(409).send({
        error: "stale_nonce",
        message: `Nonce ${nonce} must be greater than last accepted nonce ${vault.last_nonce}`,
      });
    }

    const effectiveVoucher = {
      ...voucher,
      domainId: config.domainId,
    };

    const sigValid = await verifyVoucher(effectiveVoucher, vault.signer_pubkey);
    if (!sigValid) {
      return reply.code(401).send({ error: "Invalid Ed25519 voucher signature" });
    }

    const accepted = store.acceptVoucherAtomic({
      vaultId: vault.id,
      cumulativeAmount: cumulative,
      price,
      nonce,
      expiresAt,
      signature: voucher.signature,
      endpoint,
    });

    if (!accepted.ok) {
      return reply.code(accepted.code).send({
        error: accepted.error,
        ...(accepted.details ?? {}),
      });
    }

    reply
      .header(FLUX402_HEADERS.RECEIPT_NONCE, String(nonce))
      .header(FLUX402_HEADERS.REMAINING, accepted.remaining.toString());
  };
}
