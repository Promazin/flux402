import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { decodeSorobanEvent } from "../src/indexer.js";

describe("Soroban XDR event decoder", () => {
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
});
