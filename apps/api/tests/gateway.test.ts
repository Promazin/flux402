import {
  buildVoucherHeaders,
  FLUX402_HEADERS,
  generateAgentKeypair,
  signVoucher,
} from "@flux402/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer, type BuiltServer } from "../src/server.js";

describe("Flux402 HTTP 402 Gateway & Batch Settler", () => {
  let srv: BuiltServer | null = null;

  afterEach(async () => {
    if (srv) {
      await srv.app.close();
      srv = null;
    }
  });

  it("enforces 402 -> signed Ed25519 voucher -> 200, rejects replays/bad sigs/caps, and batch-settles", async () => {
    srv = await buildServer({ dbPath: ":memory:" });
    const { app, config } = srv;
    const kp = await generateAgentKeypair();

    // 1. Open vault via REST API (deposit 12_000 stroops, cap 12_000 stroops)
    const createRes = await app.inject({
      method: "POST",
      url: "/api/vaults",
      payload: {
        consumer: "GCONSUMERFLUX402TESTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
        providerId: 1,
        signerPubkey: kp.publicKeyHex,
        deposited: "12000",
        maxSpend: "12000",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { vault } = createRes.json();

    // 2. Unauthenticated call returns 402 Payment Required with Flux402 headers
    const unauth = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      payload: { text: "Stellar Soroban enables sub-cent pay-per-call AI settlement." },
    });
    expect(unauth.statusCode).toBe(402);
    expect(unauth.headers[FLUX402_HEADERS.PRICE]).toBe("5000");
    expect(unauth.headers[FLUX402_HEADERS.DOMAIN_ID]).toBe(config.domainId);

    // 3. Valid voucher (nonce 1, cumulative 5_000) succeeds with receipt headers
    const v1 = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: vault.id,
        cumulativeAmount: 5_000n,
        nonce: 1n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const ok1 = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(v1),
      payload: { text: "Stellar Soroban enables sub-cent pay-per-call AI settlement." },
    });
    expect(ok1.statusCode).toBe(200);
    expect(ok1.headers[FLUX402_HEADERS.RECEIPT_NONCE]).toBe("1");
    expect(ok1.headers[FLUX402_HEADERS.REMAINING]).toBe("7000");

    // 4. Replaying nonce 1 is rejected with 409 Conflict
    const replay = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(v1),
      payload: { text: "Replay attempt" },
    });
    expect(replay.statusCode).toBe(409);

    // 5. Invalid signature is rejected with 401
    const otherKp = await generateAgentKeypair();
    const badSig = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: vault.id,
        cumulativeAmount: 10_000n,
        nonce: 2n,
        expiresAt: 0n,
      },
      otherKp.privateKeyHex,
    );
    const unauthSig = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(badSig),
      payload: { text: "Forged signature" },
    });
    expect(unauthSig.statusCode).toBe(401);

    // 6. Second valid call (nonce 2, cumulative 10_000) succeeds
    const v2 = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: vault.id,
        cumulativeAmount: 10_000n,
        nonce: 2n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const ok2 = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(v2),
      payload: { text: "Second metered call." },
    });
    expect(ok2.statusCode).toBe(200);
    expect(ok2.headers[FLUX402_HEADERS.REMAINING]).toBe("2000");

    // 7. Third call (15_000 > 12_000 cap) is rejected with 402
    const v3 = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: vault.id,
        cumulativeAmount: 15_000n,
        nonce: 3n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const overCap = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(v3),
      payload: { text: "Over cap" },
    });
    expect(overCap.statusCode).toBe(402);

    // 8. Batch settle compresses both off-chain calls into 1 settlement batch
    const settleRes = await app.inject({
      method: "POST",
      url: "/api/settlements/run",
    });
    expect(settleRes.statusCode).toBe(200);
    const settled = settleRes.json();
    expect(settled.settledVaults).toBe(1);
    expect(settled.settledVouchers).toBe(2);
    expect(settled.totalDeltaStroops).toBe("10000");

    const statsRes = await app.inject({ method: "GET", url: "/api/stats" });
    const stats = statsRes.json();
    expect(stats.totalCalls).toBe(2);
    expect(stats.settlementBatches).toBe(1);
    expect(stats.compressionRatio).toBe(2);
  });
});
