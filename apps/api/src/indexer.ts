import { scValToNative, xdr } from "@stellar/stellar-sdk";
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

export interface RawSorobanEvent {
  ledger: number;
  contractId: string;
  topic?: string[];
  value?: unknown;
}

function tryDecodeScValBase64(item: unknown): unknown {
  if (typeof item !== "string") return item;
  try {
    const scVal = xdr.ScVal.fromXDR(item, "base64");
    return scValToNative(scVal);
  } catch {
    return item;
  }
}

export function normalizeForJson(val: unknown): unknown {
  if (typeof val === "bigint") return val.toString();
  if (val instanceof Uint8Array) return Buffer.from(val).toString("hex");
  if (Array.isArray(val)) return val.map(normalizeForJson);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = normalizeForJson(v);
    }
    return out;
  }
  return val;
}

export function decodeSorobanEvent(ev: RawSorobanEvent): {
  ledger: number;
  contractId: string;
  eventType: string;
  payload: unknown;
} {
  const decodedTopics = (ev.topic ?? []).map((t) =>
    String(normalizeForJson(tryDecodeScValBase64(t))),
  );
  const decodedValue = normalizeForJson(tryDecodeScValBase64(ev.value));

  return {
    ledger: ev.ledger,
    contractId: ev.contractId,
    eventType: decodedTopics.join(":") || "contract_event",
    payload: decodedValue,
  };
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
      return;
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
        result?: { events?: RawSorobanEvent[]; latestLedger?: number };
        error?: { message?: string };
      };
      if (json.error) {
        throw new Error(json.error.message ?? "Soroban RPC error");
      }

      const events = json.result?.events ?? [];
      for (const rawEv of events) {
        const decoded = decodeSorobanEvent(rawEv);
        this.store.insertChainEvent({
          ledger: decoded.ledger,
          contractId: decoded.contractId,
          eventType: decoded.eventType,
          payload: decoded.payload,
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
