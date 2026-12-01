import crypto from "node:crypto";
import type { AppConfig } from "./config.js";
import type { FluxStore, SettlementRow } from "./db.js";
import type { SorobanIndexer } from "./indexer.js";

export interface BatchSettleResult {
  settlements: SettlementRow[];
  settledVaults: number;
  settledVouchers: number;
  totalDeltaStroops: string;
}

export class BatchSettler {
  constructor(
    private readonly store: FluxStore,
    private readonly indexer: SorobanIndexer,
    private readonly config: AppConfig,
  ) {}

  async settleAllPending(): Promise<BatchSettleResult> {
    const vaults = this.store.listVaults();
    const byProvider = new Map<string, typeof vaults>();

    for (const v of vaults) {
      const delta = BigInt(v.pending_cumulative) - BigInt(v.settled);
      if (delta > 0n && v.status !== "Closed") {
        const list = byProvider.get(v.provider_address) ?? [];
        list.push(v);
        byProvider.set(v.provider_address, list);
      }
    }

    const settlements: SettlementRow[] = [];
    let settledVaults = 0;
    let settledVouchers = 0;
    let grandTotalDelta = 0n;

    const now = Math.floor(Date.now() / 1000);
    const mode: "soroban" | "sandbox" = this.config.vaultContractId
      ? "soroban"
      : "sandbox";

    for (const [providerAddress, providerVaults] of byProvider.entries()) {
      let batchDelta = 0n;
      let batchVouchers = 0;
      const txHash = crypto.randomBytes(32).toString("hex");

      for (const v of providerVaults) {
        const delta = BigInt(v.pending_cumulative) - BigInt(v.settled);
        batchDelta += delta;
        settledVaults++;

        const res = this.store.db
          .prepare(
            "UPDATE vouchers SET settled_tx_hash = ? WHERE vault_id = ? AND settled_tx_hash IS NULL",
          )
          .run(txHash, v.id);
        batchVouchers += Number(res.changes);

        this.store.db
          .prepare(
            "UPDATE vaults SET settled = ?, settled_nonce = ?, updated_at = ? WHERE id = ?",
          )
          .run(v.pending_cumulative, v.last_nonce, now, v.id);
      }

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
        vaultCount: providerVaults.length,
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
    };
  }
}
