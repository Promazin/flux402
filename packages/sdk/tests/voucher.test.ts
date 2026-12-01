import { describe, expect, it } from "vitest";
import {
  bytesToHex,
  encodeVoucherPayload,
  generateAgentKeypair,
  signVoucher,
  verifyVoucher,
  VOUCHER_PAYLOAD_LENGTH,
} from "../src/index.js";

describe("voucher codec & ed25519 signatures", () => {
  it("encodes the exact deterministic 80-byte test vector matching Soroban meter-vault", () => {
    const domainId = "ab".repeat(32);
    const payload = encodeVoucherPayload({
      domainId,
      vaultId: 1n,
      cumulativeAmount: 50_000n,
      nonce: 3n,
      expiresAt: 1_800_000_000n,
    });

    expect(payload.length).toBe(VOUCHER_PAYLOAD_LENGTH);
    expect(new TextDecoder().decode(payload.slice(0, 8))).toBe("FLUX402V");
    expect(bytesToHex(payload.slice(8, 40))).toBe(domainId);

    const view = new DataView(payload.buffer);
    expect(view.getBigUint64(40, false)).toBe(1n);
    // 50_000 = 0xc350
    expect(view.getBigUint64(48, false)).toBe(0n);
    expect(view.getBigUint64(56, false)).toBe(50_000n);
    expect(view.getBigUint64(64, false)).toBe(3n);
    expect(view.getBigUint64(72, false)).toBe(1_800_000_000n);
  });

  it("signs and verifies a voucher and rejects tampering", async () => {
    const kp = await generateAgentKeypair();
    const voucher = await signVoucher(
      {
        domainId: "cd".repeat(32),
        vaultId: 42n,
        cumulativeAmount: 125_000n,
        nonce: 7n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );

    expect(await verifyVoucher(voucher, kp.publicKeyHex)).toBe(true);

    // Tamper cumulative amount
    const tampered = { ...voucher, cumulativeAmount: "125001" };
    expect(await verifyVoucher(tampered, kp.publicKeyHex)).toBe(false);

    // Wrong pubkey
    const other = await generateAgentKeypair();
    expect(await verifyVoucher(voucher, other.publicKeyHex)).toBe(false);
  });
});
