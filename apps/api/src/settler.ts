import crypto from "node:crypto";
import type { SignedVoucher } from "@flux402/sdk";
import { buildBatchSettleTx, submitSignedTx } from "@flux402/sdk/soroban";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { AppConfig } from "./config.js";
import type { FluxStore, SettlementRow, VoucherRow } from "./db.js";
import type { SorobanIndexer } from "./indexer.js";

export interface BatchSettleResult {
  settlements: SettlementRow[];
  settledVaults: number;
  settledVouchers: number;
  totalDeltaStroops: string;
  skippedExpired: number;
  errors: string[];
}

export class BatchSettler {
  private autoTimer: NodeJS.Timeout | null = null;
  private settling = false;

  constructor(
    private readonly store: FluxStore,
    private readonly indexer: SorobanIndexer,
    private readonly config: AppConfig,
  ) {}

  startAutoSettler(): void {
    if (this.autoTimer || this.config.autoSettleIntervalMs <= 0) return;
    this.autoTimer = setInterval(() => {
      const stats = this.store.getStats();
      if (
        BigInt(stats.totalPendingStroops) >=
        BigInt(this.config.autoSettleThresholdStroops)
      ) {
        void this.settleAllPending();
      }
    }, this.config.autoSettleIntervalMs);
  }

  stopAutoSettler(): void {
    if (this.autoTimer) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
  }

  private resolveProviderKeypair(providerAddress: string): Keypair | null {
    const specific = this.config.providerSecretKeys[providerAddress];
    if (specific) {
      try {
        const kp = Keypair.fromSecret(specific);
        if (kp.publicKey() === providerAddress) return kp;
      } catch {
        // Ignore invalid secret
      }
    }
    if (this.config.providerSecretKey) {
      try {
        const kp = Keypair.fromSecret(this.config.providerSecretKey);
        if (kp.publicKey() === providerAddress) return kp;
      } catch {
        // Ignore invalid secret
      }
    }
    return null;
  }

  async settleAllPending(): Promise<BatchSettleResult> {
    if (this.settling) {
      return {
        settlements: [],
        settledVaults: 0,
        settledVouchers: 0,
        totalDeltaStroops: "0",
        skippedExpired: 0,
        errors: ["Settlement already in progress"],
      };
    }

    this.settling = true;
    try {
      const vaults = this.store.listVaults();
      const groups = new Map<
        string,
        { providerAddress: string; onChain: boolean; vaults: typeof vaults }
      >();

      for (const v of vaults) {
        const delta = BigInt(v.pending_cumulative) - BigInt(v.settled);
        if (delta > 0n && v.status !== "Closed") {
          const onChain = v.on_chain === 1;
          const key = `${v.provider_address}:${onChain ? "1" : "0"}`;
          const existing = groups.get(key) ?? {
            providerAddress: v.provider_address,
            onChain,
            vaults: [],
          };
          existing.vaults.push(v);
          groups.set(key, existing);
        }
      }

      const settlements: SettlementRow[] = [];
      let settledVaults = 0;
      let settledVouchers = 0;
      let grandTotalDelta = 0n;
      let skippedExpired = 0;
      const errors: string[] = [];

      const now = Math.floor(Date.now() / 1000);

      for (const group of groups.values()) {
        const { providerAddress, onChain, vaults: providerVaults } = group;
        const settleableVaults: typeof providerVaults = [];
        const latestVouchers: SignedVoucher[] = [];

        for (const v of providerVaults) {
          const latest = this.store.db
            .prepare(
              `SELECT * FROM vouchers
               WHERE vault_id = ? AND settled_tx_hash IS NULL
                 AND (expires_at = 0 OR expires_at > ?)
               ORDER BY nonce DESC LIMIT 1`,
            )
            .get(v.id, now) as unknown as VoucherRow | undefined;

          if (!latest) {
            skippedExpired++;
            continue;
          }

          settleableVaults.push(v);
          latestVouchers.push({
            domainId: this.config.domainId,
            vaultId: String(latest.vault_id),
            cumulativeAmount: latest.cumulative_amount,
            nonce: String(latest.nonce),
            expiresAt: String(latest.expires_at),
            signature: latest.signature,
          });
        }

        if (settleableVaults.length === 0) {
          continue;
        }

        let txHash = crypto.randomBytes(32).toString("hex");
        let mode: "soroban" | "sandbox" = "sandbox";

        if (onChain) {
          if (!this.config.vaultContractId) {
            errors.push(
              `Cannot settle on-chain vaults for ${providerAddress}: VAULT_CONTRACT_ID is not configured`,
            );
            continue;
          }

          const kp = this.resolveProviderKeypair(providerAddress);
          if (!kp) {
            errors.push(
              `No signing key configured for on-chain provider ${providerAddress}; settle via Freighter in the UI`,
            );
            continue;
          }

          try {
            const { xdr } = await buildBatchSettleTx({
              rpcUrl: this.config.sorobanRpcUrl,
              networkPassphrase: this.config.networkPassphrase,
              vaultContractId: this.config.vaultContractId,
              provider: kp.publicKey(),
              vouchers: latestVouchers,
            });
            const tx = TransactionBuilder.fromXDR(xdr, this.config.networkPassphrase);
            tx.sign(kp);
            const res = await submitSignedTx({
              rpcUrl: this.config.sorobanRpcUrl,
              networkPassphrase: this.config.networkPassphrase,
              signedXdr: tx.toXDR(),
            });
            if (res.status !== "SUCCESS") {
              errors.push(
                `On-chain batch_settle for ${providerAddress} returned status ${res.status} (tx: ${res.hash})`,
              );
              continue;
            }
            txHash = res.hash;
            mode = "soroban";
          } catch (err) {
            errors.push(
              `On-chain batch_settle failed for ${providerAddress}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
            continue;
          }
        }

        let batchDelta = 0n;
        let batchVouchers = 0;

        for (let i = 0; i < settleableVaults.length; i++) {
          const v = settleableVaults[i];
          const latest = latestVouchers[i];
          const settledCumulative = BigInt(latest.cumulativeAmount);
          const delta = settledCumulative - BigInt(v.settled);
          if (delta <= 0n) continue;

          batchDelta += delta;
          settledVaults++;

          const res = this.store.db
            .prepare(
              "UPDATE vouchers SET settled_tx_hash = ? WHERE vault_id = ? AND nonce <= ? AND settled_tx_hash IS NULL",
            )
            .run(txHash, v.id, Number(latest.nonce));
          batchVouchers += Number(res.changes);

          this.store.db
            .prepare(
              "UPDATE vaults SET settled = ?, settled_nonce = ?, updated_at = ? WHERE id = ?",
            )
            .run(latest.cumulativeAmount, Number(latest.nonce), now, v.id);
        }

        if (batchDelta <= 0n) continue;

        const fee = (batchDelta * BigInt(this.config.feeBps)) / 10_000n;
        grandTotalDelta += batchDelta;
        settledVouchers += batchVouchers;

        const sRes = this.store.db
          .prepare(
            `INSERT INTO settlements (provider_address, tx_hash, voucher_count, total_delta, fee_amount, mode, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            providerAddress,
            txHash,
            batchVouchers,
            batchDelta.toString(),
            fee.toString(),
            mode,
            now,
          );

        const settlement = this.store.db
          .prepare("SELECT * FROM settlements WHERE id = ?")
          .get(Number(sRes.lastInsertRowid)) as unknown as SettlementRow;
        settlements.push(settlement);

        this.indexer.recordLocalEvent("vault:batch_settle", {
          provider: providerAddress,
          txHash,
          mode,
          vaultCount: settleableVaults.length,
          voucherCount: batchVouchers,
          totalDelta: batchDelta.toString(),
          fee: fee.toString(),
        });
      }

      return {
        settlements,
        settledVaults,
        settledVouchers,
        totalDeltaStroops: grandTotalDelta.toString(),
        skippedExpired,
        errors,
      };
    } finally {
      this.settling = false;
    }
  }
}
