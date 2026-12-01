import type { AppConfig } from "./config.js";
import type { FluxStore } from "./db.js";

export interface IndexerStatus {
  mode: "soroban-rpc" | "sandbox";
  running: boolean;
  lastLedger: number;
  vaultContractId: string;
  lastPollAt: number | null;
  lastError: string | null;
}

interface SorobanEvent {
  ledger: number;
  contractId: string;
  topic: string[];
  value: unknown;
}

export class SorobanIndexer {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastPollAt: number | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly store: FluxStore,
    private readonly config: AppConfig,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    if (!this.config.vaultContractId) {
      return; // Sandbox mode: no remote RPC polling needed
    }
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.config.indexerPollMs);
    void this.pollOnce();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getStatus(): IndexerStatus {
    const cursor = Number(this.store.getIndexerCursor("last_ledger") ?? "0");
    return {
      mode: this.config.vaultContractId ? "soroban-rpc" : "sandbox",
      running: this.running,
      lastLedger: cursor,
      vaultContractId: this.config.vaultContractId || "sandbox-local-vault",
      lastPollAt: this.lastPollAt,
      lastError: this.lastError,
    };
  }

  recordLocalEvent(eventType: string, payload: unknown): void {
    const current = Number(this.store.getIndexerCursor("last_ledger") ?? "1000");
    const nextLedger = current + 1;
    this.store.setIndexerCursor("last_ledger", String(nextLedger));
    this.store.insertChainEvent({
      ledger: nextLedger,
      contractId: this.config.vaultContractId || "CA_SANDBOX_METER_VAULT",
      eventType,
      payload,
    });
  }

  async pollOnce(): Promise<number> {
    if (!this.config.vaultContractId) {
      return 0;
    }
    this.lastPollAt = Math.floor(Date.now() / 1000);
    const lastLedger = Number(this.store.getIndexerCursor("last_ledger") ?? "0");

    try {
      const body = {
        jsonrpc: "2.0",
        id: 1,
        method: "getEvents",
        params: {
          startLedger: lastLedger > 0 ? lastLedger + 1 : undefined,
          filters: [
            {
              type: "contract",
              contractIds: [this.config.vaultContractId],
            },
          ],
          pagination: { limit: 100 },
        },
      };

      const res = await fetch(this.config.sorobanRpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(`Soroban RPC HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        result?: { events?: SorobanEvent[]; latestLedger?: number };
        error?: { message?: string };
      };
      if (json.error) {
        throw new Error(json.error.message ?? "Soroban RPC error");
      }

      const events = json.result?.events ?? [];
      for (const ev of events) {
        this.store.insertChainEvent({
          ledger: ev.ledger,
          contractId: ev.contractId,
          eventType: ev.topic.join(":") || "contract_event",
          payload: ev.value,
        });
      }

      const latest = json.result?.latestLedger;
      if (latest && latest > lastLedger) {
        this.store.setIndexerCursor("last_ledger", String(latest));
      }
      this.lastError = null;
      return events.length;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return 0;
    }
  }
}
