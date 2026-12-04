export interface VoucherInput {
  /** 32-byte domain separator (hex string, 64 hex chars, optional 0x prefix) */
  domainId: string;
  vaultId: bigint | number;
  cumulativeAmount: bigint | number;
  nonce: bigint | number;
  /** Unix timestamp in seconds; 0n means no expiry */
  expiresAt?: bigint | number;
}

export interface SignedVoucher {
  domainId: string;
  vaultId: string;
  cumulativeAmount: string;
  nonce: string;
  expiresAt: string;
  /** 64-byte Ed25519 signature encoded as 128-char lowercase hex */
  signature: string;
}

export interface AgentKeypair {
  /** 32-byte Ed25519 private key (64-char hex) */
  privateKeyHex: string;
  /** 32-byte Ed25519 public key (64-char hex) */
  publicKeyHex: string;
}

export interface PaymentRequirement {
  price: bigint;
  domainId: string;
  provider: string;
}

export interface Flux402ClientOptions {
  vaultId: bigint | number;
  domainId: string;
  privateKeyHex: string;
  expectedProvider?: string;
  initialCumulativeAmount?: bigint | number;
  initialNonce?: bigint | number;
  maxSpend?: bigint | number;
  ttlSeconds?: number;
  fetchImpl?: typeof fetch;
  onPayment?: (event: {
    url: string;
    price: bigint;
    cumulativeAmount: bigint;
    nonce: bigint;
    voucher: SignedVoucher;
  }) => void;
}
