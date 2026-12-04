import { DatabaseSync } from "node:sqlite";

export interface ProviderRow {
  id: number;
  owner: string;
  payout: string;
  name: string;
  description: string;
  endpoint_base: string;
  upstream_url: string;
  price_per_call: string;
  active: number;
  on_chain: number;
  created_at: number;
}

export interface VaultRow {
  id: number;
  consumer: string;
  provider_id: number;
  provider_address: string;
  signer_pubkey: string;
  deposited: string;
  settled: string;
  pending_cumulative: string;
  max_spend: string;
  last_nonce: number;
  settled_nonce: number;
  status: "Active" | "Closing" | "Closed";
  unlock_time: number;
  on_chain: number;
  created_at: number;
  updated_at: number;
}

export interface VoucherRow {
  id: number;
  vault_id: number;
  cumulative_amount: string;
  delta_amount: string;
  nonce: number;
  expires_at: number;
  signature: string;
  endpoint: string;
  settled_tx_hash: string | null;
  created_at: number;
}

export interface SettlementRow {
  id: number;
  provider_address: string;
  tx_hash: string;
  voucher_count: number;
  total_delta: string;
  fee_amount: string;
  mode: "soroban" | "sandbox";
  created_at: number;
}

export interface ChainEventRow {
  id: number;
  ledger: number;
  contract_id: string;
  event_type: string;
  payload_json: string;
  created_at: number;
}

export class FluxStore {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.migrate();
    this.seedProviders();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS providers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        payout TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        endpoint_base TEXT NOT NULL UNIQUE,
        upstream_url TEXT NOT NULL DEFAULT '',
        price_per_call TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        on_chain INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vaults (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        consumer TEXT NOT NULL,
        provider_id INTEGER NOT NULL,
        provider_address TEXT NOT NULL,
        signer_pubkey TEXT NOT NULL,
        deposited TEXT NOT NULL,
        settled TEXT NOT NULL DEFAULT '0',
        pending_cumulative TEXT NOT NULL DEFAULT '0',
        max_spend TEXT NOT NULL,
        last_nonce INTEGER NOT NULL DEFAULT 0,
        settled_nonce INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Active',
        unlock_time INTEGER NOT NULL DEFAULT 0,
        on_chain INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vouchers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vault_id INTEGER NOT NULL,
        cumulative_amount TEXT NOT NULL,
        delta_amount TEXT NOT NULL,
        nonce INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        signature TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        settled_tx_hash TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settlements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider_address TEXT NOT NULL,
        tx_hash TEXT NOT NULL,
        voucher_count INTEGER NOT NULL,
        total_delta TEXT NOT NULL,
        fee_amount TEXT NOT NULL,
        mode TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chain_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ledger INTEGER NOT NULL,
        contract_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS indexer_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    for (const alterSql of [
      "ALTER TABLE providers ADD COLUMN on_chain INTEGER NOT NULL DEFAULT 0;",
      "ALTER TABLE vaults ADD COLUMN on_chain INTEGER NOT NULL DEFAULT 0;",
    ]) {
      try {
        this.db.exec(alterSql);
      } catch {
        // Column already exists
      }
    }
  }

  private seedProviders(): void {
    const countRow = this.db
      .prepare("SELECT COUNT(*) as cnt FROM providers")
      .get() as { cnt: number };
    if (countRow.cnt > 0) return;

    const now = Math.floor(Date.now() / 1000);
    const insert = this.db.prepare(`
      INSERT INTO providers (owner, payout, name, description, endpoint_base, price_per_call, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `);

    insert.run(
      "GBPROVIDER1FLUX402SUMMARIZERXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      "GBPROVIDER1FLUX402SUMMARIZERXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      "Stellar AI Summarizer",
      "Pay-per-call LLM text distillation & key-point extraction for autonomous agents.",
      "/v1/metered/summarize",
      "5000", // 0.0005 USDC
      now,
    );
    insert.run(
      "GBPROVIDER2FLUX402ORACLEXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      "GBPROVIDER2FLUX402ORACLEXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      "Live FX & Liquidity Oracle",
      "Sub-cent real-time XLM/USDC/EURC spot quotes and Soroban pool depth.",
      "/v1/metered/oracle",
      "2000", // 0.0002 USDC
      now,
    );
    insert.run(
      "GBPROVIDER3FLUX402SENTIMENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      "GBPROVIDER3FLUX402SENTIMENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      "Market Sentiment Classifier",
      "Low-latency financial sentiment & risk signal scoring per API call.",
      "/v1/metered/sentiment",
      "3000", // 0.0003 USDC
      now,
    );
  }

  listProviders(): ProviderRow[] {
    return this.db
      .prepare("SELECT * FROM providers ORDER BY id ASC")
      .all() as unknown as ProviderRow[];
  }

  getProviderById(id: number): ProviderRow | undefined {
    return this.db
      .prepare("SELECT * FROM providers WHERE id = ?")
      .get(id) as unknown as ProviderRow | undefined;
  }

  getProviderByEndpoint(endpointBase: string): ProviderRow | undefined {
    return this.db
      .prepare("SELECT * FROM providers WHERE endpoint_base = ?")
      .get(endpointBase) as unknown as ProviderRow | undefined;
  }

  createProvider(input: {
    id?: number;
    owner: string;
    payout: string;
    name: string;
    description: string;
    endpointBase: string;
    upstreamUrl?: string;
    pricePerCall: string;
    onChain?: boolean;
  }): ProviderRow {
    const now = Math.floor(Date.now() / 1000);
    const onChain = input.onChain ? 1 : 0;
    if (input.id !== undefined) {
      this.db
        .prepare(
          `INSERT INTO providers
           (id, owner, payout, name, description, endpoint_base, upstream_url, price_per_call, active, on_chain, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             owner = excluded.owner,
             payout = excluded.payout,
             name = excluded.name,
             description = excluded.description,
             upstream_url = excluded.upstream_url,
             price_per_call = excluded.price_per_call,
             on_chain = excluded.on_chain`,
        )
        .run(
          input.id,
          input.owner,
          input.payout,
          input.name,
          input.description,
          input.endpointBase,
          input.upstreamUrl ?? "",
          input.pricePerCall,
          onChain,
          now,
        );
      return this.getProviderById(input.id)!;
    }

    const res = this.db
      .prepare(
        `INSERT INTO providers
         (owner, payout, name, description, endpoint_base, upstream_url, price_per_call, active, on_chain, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        input.owner,
        input.payout,
        input.name,
        input.description,
        input.endpointBase,
        input.upstreamUrl ?? "",
        input.pricePerCall,
        onChain,
        now,
      );
    return this.getProviderById(Number(res.lastInsertRowid))!;
  }

  setProviderStatus(id: number, active: boolean): ProviderRow | undefined {
    this.db
      .prepare("UPDATE providers SET active = ? WHERE id = ?")
      .run(active ? 1 : 0, id);
    return this.getProviderById(id);
  }

  listVaults(): VaultRow[] {
    return this.db
      .prepare("SELECT * FROM vaults ORDER BY id DESC")
      .all() as unknown as VaultRow[];
  }

  getVault(id: number): VaultRow | undefined {
    return this.db
      .prepare("SELECT * FROM vaults WHERE id = ?")
      .get(id) as unknown as VaultRow | undefined;
  }

  createVault(input: {
    id?: number;
    consumer: string;
    providerId: number;
    providerAddress: string;
    signerPubkey: string;
    deposited: string;
    maxSpend: string;
    onChain?: boolean;
  }): VaultRow {
    const now = Math.floor(Date.now() / 1000);
    const onChain = input.onChain ? 1 : 0;
    if (input.id !== undefined) {
      this.db
        .prepare(
          `INSERT INTO vaults
           (id, consumer, provider_id, provider_address, signer_pubkey, deposited, settled, pending_cumulative, max_spend, last_nonce, settled_nonce, status, unlock_time, on_chain, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, '0', '0', ?, 0, 0, 'Active', 0, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             consumer = excluded.consumer,
             provider_id = excluded.provider_id,
             provider_address = excluded.provider_address,
             signer_pubkey = excluded.signer_pubkey,
             deposited = excluded.deposited,
             max_spend = excluded.max_spend,
             on_chain = excluded.on_chain,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.id,
          input.consumer,
          input.providerId,
          input.providerAddress,
          input.signerPubkey,
          input.deposited,
          input.maxSpend,
          onChain,
          now,
          now,
        );
      return this.getVault(input.id)!;
    }

    const res = this.db
      .prepare(
        `INSERT INTO vaults
         (consumer, provider_id, provider_address, signer_pubkey, deposited, settled, pending_cumulative, max_spend, last_nonce, settled_nonce, status, unlock_time, on_chain, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '0', '0', ?, 0, 0, 'Active', 0, ?, ?, ?)`,
      )
      .run(
        input.consumer,
        input.providerId,
        input.providerAddress,
        input.signerPubkey,
        input.deposited,
        input.maxSpend,
        onChain,
        now,
        now,
      );
    return this.getVault(Number(res.lastInsertRowid))!;
  }

  topUpVault(id: number, addAmount: bigint): VaultRow {
    const vault = this.getVault(id);
    if (!vault) throw new Error("Vault not found");
    const nextDeposited = (BigInt(vault.deposited) + addAmount).toString();
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare("UPDATE vaults SET deposited = ?, updated_at = ? WHERE id = ?")
      .run(nextDeposited, now, id);
    return this.getVault(id)!;
  }

  requestCloseVault(id: number, gracePeriodSecs: number): VaultRow {
    const now = Math.floor(Date.now() / 1000);
    const unlock = now + gracePeriodSecs;
    this.db
      .prepare(
        "UPDATE vaults SET status = 'Closing', unlock_time = ?, updated_at = ? WHERE id = ?",
      )
      .run(unlock, now, id);
    return this.getVault(id)!;
  }

  finalizeCloseVault(id: number): VaultRow {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare("UPDATE vaults SET status = 'Closed', updated_at = ? WHERE id = ?")
      .run(now, id);
    return this.getVault(id)!;
  }

  updateVaultSpendCap(id: number, maxSpend: string): VaultRow {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare("UPDATE vaults SET max_spend = ?, updated_at = ? WHERE id = ?")
      .run(maxSpend, now, id);
    return this.getVault(id)!;
  }

  reconcileVaultOpened(input: {
    vaultId: number;
    consumer: string;
    provider: string;
    deposit: string;
    maxSpend: string;
  }): void {
    const existing = this.getVault(input.vaultId);
    const now = Math.floor(Date.now() / 1000);
    if (existing) {
      this.db
        .prepare(
          "UPDATE vaults SET deposited = ?, max_spend = ?, on_chain = 1, updated_at = ? WHERE id = ?",
        )
        .run(input.deposit, input.maxSpend, now, input.vaultId);
      return;
    }
    const provider = this.listProviders().find((p) => p.payout === input.provider);
    this.createVault({
      id: input.vaultId,
      consumer: input.consumer,
      providerId: provider?.id ?? 0,
      providerAddress: input.provider,
      signerPubkey: "",
      deposited: input.deposit,
      maxSpend: input.maxSpend,
      onChain: true,
    });
  }

  reconcileVaultToppedUp(input: { vaultId: number; newDeposited: string }): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare("UPDATE vaults SET deposited = ?, updated_at = ? WHERE id = ?")
      .run(input.newDeposited, now, input.vaultId);
  }

  reconcileVoucherSettled(input: {
    vaultId: number;
    nonce: number;
    cumulativeSettled: string;
  }): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        `UPDATE vaults
         SET settled = ?,
             settled_nonce = MAX(settled_nonce, ?),
             last_nonce = MAX(last_nonce, ?),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(input.cumulativeSettled, input.nonce, input.nonce, now, input.vaultId);
    this.db
      .prepare(
        `UPDATE vouchers
         SET settled_tx_hash = COALESCE(settled_tx_hash, 'onchain-indexed')
         WHERE vault_id = ? AND nonce <= ? AND settled_tx_hash IS NULL`,
      )
      .run(input.vaultId, input.nonce);
  }

  reconcileCloseRequested(input: { vaultId: number; unlockTime: number }): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        "UPDATE vaults SET status = 'Closing', unlock_time = ?, updated_at = ? WHERE id = ?",
      )
      .run(input.unlockTime, now, input.vaultId);
  }

  reconcileVaultClosed(input: { vaultId: number }): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare("UPDATE vaults SET status = 'Closed', updated_at = ? WHERE id = ?")
      .run(now, input.vaultId);
  }

  reconcileProviderStatus(input: { providerId: number; active: boolean }): void {
    this.setProviderStatus(input.providerId, input.active);
  }

  acceptVoucherAtomic(input: {
    vaultId: number;
    cumulativeAmount: bigint;
    price: bigint;
    nonce: number;
    expiresAt: number;
    signature: string;
    endpoint: string;
  }):
    | { ok: true; voucher: VoucherRow; remaining: bigint }
    | {
        ok: false;
        code: 402 | 404 | 409;
        error: string;
        details?: Record<string, string>;
      } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const vault = this.getVault(input.vaultId);
      if (!vault) {
        this.db.exec("ROLLBACK");
        return { ok: false, code: 404, error: "Vault not found" };
      }
      if (vault.status !== "Active") {
        this.db.exec("ROLLBACK");
        return {
          ok: false,
          code: 402,
          error: `Vault is ${vault.status}, cannot meter calls`,
        };
      }
      if (input.nonce <= vault.last_nonce) {
        this.db.exec("ROLLBACK");
        return {
          ok: false,
          code: 409,
          error: "stale_nonce",
          details: {
            message: `Nonce ${input.nonce} must be greater than last accepted nonce ${vault.last_nonce}`,
          },
        };
      }

      const prevPending = BigInt(vault.pending_cumulative);
      const delta = input.cumulativeAmount - prevPending;
      if (delta < input.price) {
        this.db.exec("ROLLBACK");
        return {
          ok: false,
          code: 402,
          error: "insufficient_voucher_delta",
          details: {
            required: input.price.toString(),
            got: delta.toString(),
          },
        };
      }

      const deposited = BigInt(vault.deposited);
      const maxSpend = BigInt(vault.max_spend);
      const ceiling = deposited < maxSpend ? deposited : maxSpend;
      if (input.cumulativeAmount > ceiling) {
        this.db.exec("ROLLBACK");
        return {
          ok: false,
          code: 402,
          error: "vault_cap_exceeded",
          details: {
            cumulative: input.cumulativeAmount.toString(),
            ceiling: ceiling.toString(),
          },
        };
      }

      const voucher = this.recordAcceptedVoucher({
        vaultId: vault.id,
        cumulativeAmount: input.cumulativeAmount.toString(),
        deltaAmount: delta.toString(),
        nonce: input.nonce,
        expiresAt: input.expiresAt,
        signature: input.signature,
        endpoint: input.endpoint,
      });

      this.db.exec("COMMIT");
      return {
        ok: true,
        voucher,
        remaining: ceiling - input.cumulativeAmount,
      };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors
      }
      throw err;
    }
  }

  recordAcceptedVoucher(input: {
    vaultId: number;
    cumulativeAmount: string;
    deltaAmount: string;
    nonce: number;
    expiresAt: number;
    signature: string;
    endpoint: string;
  }): VoucherRow {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        "UPDATE vaults SET pending_cumulative = ?, last_nonce = ?, updated_at = ? WHERE id = ?",
      )
      .run(input.cumulativeAmount, input.nonce, now, input.vaultId);

    const res = this.db
      .prepare(
        `INSERT INTO vouchers
         (vault_id, cumulative_amount, delta_amount, nonce, expires_at, signature, endpoint, settled_tx_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        input.vaultId,
        input.cumulativeAmount,
        input.deltaAmount,
        input.nonce,
        input.expiresAt,
        input.signature,
        input.endpoint,
        now,
      );

    return this.db
      .prepare("SELECT * FROM vouchers WHERE id = ?")
      .get(Number(res.lastInsertRowid)) as unknown as VoucherRow;
  }

  listVouchers(limit = 50): VoucherRow[] {
    return this.db
      .prepare("SELECT * FROM vouchers ORDER BY id DESC LIMIT ?")
      .all(limit) as unknown as VoucherRow[];
  }

  listSettlements(limit = 50): SettlementRow[] {
    return this.db
      .prepare("SELECT * FROM settlements ORDER BY id DESC LIMIT ?")
      .all(limit) as unknown as SettlementRow[];
  }

  listEvents(limit = 50): ChainEventRow[] {
    return this.db
      .prepare("SELECT * FROM chain_events ORDER BY id DESC LIMIT ?")
      .all(limit) as unknown as ChainEventRow[];
  }

  insertChainEvent(input: {
    ledger: number;
    contractId: string;
    eventType: string;
    payload: unknown;
  }): ChainEventRow {
    const now = Math.floor(Date.now() / 1000);
    const res = this.db
      .prepare(
        "INSERT INTO chain_events (ledger, contract_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        input.ledger,
        input.contractId,
        input.eventType,
        JSON.stringify(input.payload),
        now,
      );
    return this.db
      .prepare("SELECT * FROM chain_events WHERE id = ?")
      .get(Number(res.lastInsertRowid)) as unknown as ChainEventRow;
  }

  getIndexerCursor(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM indexer_state WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setIndexerCursor(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO indexer_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  getStats() {
    const vaults = this.listVaults();
    const vouchers = this.db
      .prepare("SELECT COUNT(*) as total, SUM(CASE WHEN settled_tx_hash IS NULL THEN 1 ELSE 0 END) as pending FROM vouchers")
      .get() as { total: number; pending: number | null };
    const settlements = this.db
      .prepare("SELECT COUNT(*) as batches FROM settlements")
      .get() as { batches: number };

    let totalDeposited = 0n;
    let totalSettled = 0n;
    let totalPending = 0n;
    let activeVaults = 0;

    for (const v of vaults) {
      totalDeposited += BigInt(v.deposited);
      totalSettled += BigInt(v.settled);
      const pending = BigInt(v.pending_cumulative) - BigInt(v.settled);
      if (pending > 0n) totalPending += pending;
      if (v.status === "Active") activeVaults++;
    }

    const totalCalls = vouchers.total ?? 0;
    const batches = settlements.batches ?? 0;
    const compressionRatio =
      batches > 0 ? Number((totalCalls / batches).toFixed(2)) : totalCalls > 0 ? totalCalls : 1;

    return {
      activeVaults,
      totalVaults: vaults.length,
      totalCalls,
      pendingVouchers: vouchers.pending ?? 0,
      settlementBatches: batches,
      compressionRatio,
      totalDepositedStroops: totalDeposited.toString(),
      totalSettledStroops: totalSettled.toString(),
      totalPendingStroops: totalPending.toString(),
    };
  }

  close(): void {
    this.db.close();
  }
}
