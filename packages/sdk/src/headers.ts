import type { PaymentRequirement, SignedVoucher } from "./types.js";

export const FLUX402_HEADERS = {
  VAULT_ID: "x-flux402-vault-id",
  AMOUNT: "x-flux402-amount",
  NONCE: "x-flux402-nonce",
  EXPIRES: "x-flux402-expires",
  SIGNATURE: "x-flux402-signature",
  DOMAIN_ID: "x-flux402-domain-id",
  PRICE: "x-flux402-price",
  PROVIDER: "x-flux402-provider",
  REMAINING: "x-flux402-remaining",
  RECEIPT_NONCE: "x-flux402-receipt-nonce",
} as const;

export function buildVoucherHeaders(voucher: SignedVoucher): Record<string, string> {
  return {
    [FLUX402_HEADERS.VAULT_ID]: voucher.vaultId,
    [FLUX402_HEADERS.AMOUNT]: voucher.cumulativeAmount,
    [FLUX402_HEADERS.NONCE]: voucher.nonce,
    [FLUX402_HEADERS.EXPIRES]: voucher.expiresAt,
    [FLUX402_HEADERS.SIGNATURE]: voucher.signature,
    [FLUX402_HEADERS.DOMAIN_ID]: voucher.domainId,
  };
}

export function parseVoucherHeaders(
  headers: Headers | Record<string, string | string[] | undefined>,
): SignedVoucher | null {
  const get = (key: string): string | undefined => {
    if (headers instanceof Headers) {
      return headers.get(key) ?? undefined;
    }
    const raw = headers[key] ?? headers[key.toLowerCase()];
    return Array.isArray(raw) ? raw[0] : raw;
  };

  const vaultId = get(FLUX402_HEADERS.VAULT_ID);
  const cumulativeAmount = get(FLUX402_HEADERS.AMOUNT);
  const nonce = get(FLUX402_HEADERS.NONCE);
  const expiresAt = get(FLUX402_HEADERS.EXPIRES) ?? "0";
  const signature = get(FLUX402_HEADERS.SIGNATURE);
  const domainId = get(FLUX402_HEADERS.DOMAIN_ID) ?? "";

  if (!vaultId || !cumulativeAmount || !nonce || !signature) {
    return null;
  }

  return {
    vaultId,
    cumulativeAmount,
    nonce,
    expiresAt,
    signature,
    domainId,
  };
}

export function parsePaymentRequiredHeaders(headers: Headers): PaymentRequirement | null {
  const priceRaw = headers.get(FLUX402_HEADERS.PRICE);
  const domainId = headers.get(FLUX402_HEADERS.DOMAIN_ID);
  const provider = headers.get(FLUX402_HEADERS.PROVIDER) ?? "";
  if (!priceRaw || !domainId) {
    return null;
  }
  return {
    price: BigInt(priceRaw),
    domainId,
    provider,
  };
}
