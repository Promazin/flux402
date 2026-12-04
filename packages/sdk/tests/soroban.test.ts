import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { generateAgentKeypair, signVoucher } from "../src/index.js";
import {
  buildFinalizeCloseTx,
  buildProviderCloseTx,
  buildRegisterProviderTx,
  buildRequestCloseTx,
  buildSetProviderStatusTx,
  buildTopUpTx,
  buildUpdateSpendCapTx,
  fetchOnChainProvider,
  fetchOnChainVault,
  voucherToScVal,
} from "../src/soroban.js";

describe("Soroban ScVal voucher encoding", () => {
  it("encodes SignedVoucher into alphabetically sorted ScMap matching Rust Voucher", async () => {
    const kp = await generateAgentKeypair();
    const voucher = await signVoucher(
      {
        domainId: "ab".repeat(32),
        vaultId: 7n,
        cumulativeAmount: 25_000n,
        nonce: 3n,
        expiresAt: 1_800_000_000n,
      },
      kp.privateKeyHex,
    );

    const scVal = voucherToScVal(voucher);
    const entries = scVal.value as unknown as xdr.ScMapEntry[];
    const keys = entries.map((e) => String(e.key.value));
    expect(keys).toEqual([
      "cumulative_amount",
      "expires_at",
      "nonce",
      "signature",
      "vault_id",
    ]);

    const native = scValToNative(scVal) as Record<string, unknown>;
    expect(native.vault_id).toBe(7n);
    expect(native.cumulative_amount).toBe(25_000n);
    expect(native.nonce).toBe(3n);
    expect(native.expires_at).toBe(1_800_000_000n);
    expect(native.signature instanceof Uint8Array).toBe(true);
    expect((native.signature as Uint8Array).length).toBe(64);
  });

  it("exports all Soroban lifecycle builders and query helpers", () => {
    expect(typeof buildTopUpTx).toBe("function");
    expect(typeof buildUpdateSpendCapTx).toBe("function");
    expect(typeof buildRequestCloseTx).toBe("function");
    expect(typeof buildFinalizeCloseTx).toBe("function");
    expect(typeof buildProviderCloseTx).toBe("function");
    expect(typeof buildRegisterProviderTx).toBe("function");
    expect(typeof buildSetProviderStatusTx).toBe("function");
    expect(typeof fetchOnChainVault).toBe("function");
    expect(typeof fetchOnChainProvider).toBe("function");
  });
});
