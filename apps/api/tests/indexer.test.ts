import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { FluxStore } from "../src/db.js";
import { decodeSorobanEvent, SorobanIndexer } from "../src/indexer.js";

describe("Soroban XDR event decoder & state reconciliation", () => {
  it("decodes base64 ScVal topics and struct values with BigInt normalization", () => {
    const t1 = xdr.ScVal.scvSymbol("vault").toXDR("base64");
    const t2 = xdr.ScVal.scvSymbol("settle").toXDR("base64");
    const t3 = nativeToScVal(42n, { type: "u64" }).toXDR("base64");
    const val = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("delta"),
        val: nativeToScVal(5000n, { type: "i128" }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("fee"),
        val: nativeToScVal(50n, { type: "i128" }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("nonce"),
        val: nativeToScVal(3n, { type: "u64" }),
      }),
    ]).toXDR("base64");

    const decoded = decodeSorobanEvent({
      ledger: 6020500,
      contractId: "CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ",
      topic: [t1, t2, t3],
      value: val,
    });

    expect(decoded.eventType).toBe("vault:settle:42");
    expect(decoded.payload).toEqual({
      delta: "5000",
      fee: "50",
      nonce: "3",
    });
  });

  it("reconciles vault events into FluxStore without corrupting RPC cursor", () => {
    const store = new FluxStore(":memory:");
    const config = loadConfig({ dbPath: ":memory:", vaultContractId: "CVAULT" });
    const indexer = new SorobanIndexer(store, config);

    // Local events advance local_ledger, leaving rpc_last_ledger untouched (0)
    indexer.recordLocalEvent("vault:open", { vaultId: 99 });
    expect(indexer.getStatus().lastLedger).toBe(0);

    // Reconcile on-chain vault:open, vault:topup, vault:settle, vault:closing, vault:closed
    indexer.applyDecodedEvent({
      ledger: 500,
      contractId: "CVAULT",
      eventType: "vault:open:77",
      payload: {
        consumer: "GCONSUMER",
        provider: "GBPROVIDER1FLUX402SUMMARIZERXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
        deposit: "100000",
        max_spend: "150000",
      },
    });
    expect(store.getVault(77)?.deposited).toBe("100000");
    expect(store.getVault(77)?.on_chain).toBe(1);

    indexer.applyDecodedEvent({
      ledger: 501,
      contractId: "CVAULT",
      eventType: "vault:topup:77",
      payload: { new_deposited: "200000" },
    });
    expect(store.getVault(77)?.deposited).toBe("200000");

    indexer.applyDecodedEvent({
      ledger: 502,
      contractId: "CVAULT",
      eventType: "vault:settle:77",
      payload: { nonce: "4", cumulative_settled: "25000" },
    });
    expect(store.getVault(77)?.settled).toBe("25000");
    expect(store.getVault(77)?.settled_nonce).toBe(4);

    indexer.applyDecodedEvent({
      ledger: 503,
      contractId: "CVAULT",
      eventType: "vault:closing:77",
      payload: { unlock_time: "1800000000" },
    });
    expect(store.getVault(77)?.status).toBe("Closing");

    indexer.applyDecodedEvent({
      ledger: 504,
      contractId: "CVAULT",
      eventType: "vault:closed:77",
      payload: { refunded: "175000" },
    });
    expect(store.getVault(77)?.status).toBe("Closed");
    store.close();
  });
});
