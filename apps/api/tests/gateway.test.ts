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

  it("enforces provider binding, domainId match, header validation, and atomic concurrency", async () => {
    srv = await buildServer({ dbPath: ":memory:" });
    const { app, config } = srv;
    const kp = await generateAgentKeypair();

    // Open vault bound to provider 1 (/v1/metered/summarize)
    const createRes = await app.inject({
      method: "POST",
      url: "/api/vaults",
      payload: {
        consumer: "GCONSUMERFLUX402TESTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
        providerId: 1,
        signerPubkey: kp.publicKeyHex,
        deposited: "20000",
        maxSpend: "20000",
      },
    });
    const { vault } = createRes.json();

    // Calling provider 2 (/v1/metered/oracle) with vault bound to provider 1 -> 403
    const vWrongProvider = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: vault.id,
        cumulativeAmount: 2_000n,
        nonce: 1n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const mismatchRes = await app.inject({
      method: "GET",
      url: "/v1/metered/oracle",
      headers: buildVoucherHeaders(vWrongProvider),
    });
    expect(mismatchRes.statusCode).toBe(403);
    expect(mismatchRes.json().error).toBe("provider_mismatch");

    // Wrong domainId -> 400
    const vWrongDomain = await signVoucher(
      {
        domainId: "00".repeat(32),
        vaultId: vault.id,
        cumulativeAmount: 5_000n,
        nonce: 1n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const domainRes = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(vWrongDomain),
      payload: { text: "Wrong domain" },
    });
    expect(domainRes.statusCode).toBe(400);
    expect(domainRes.json().error).toBe("domain_mismatch");

    // Malformed numeric header -> 400
    const badHeaderRes = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: {
        ...buildVoucherHeaders(vWrongProvider),
        [FLUX402_HEADERS.NONCE]: "not-a-number",
      },
      payload: { text: "Malformed" },
    });
    expect(badHeaderRes.statusCode).toBe(400);

    // Concurrent requests with same nonce=1 -> exactly one 200 and one 409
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
    const [c1, c2] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/v1/metered/summarize",
        headers: buildVoucherHeaders(v1),
        payload: { text: "Concurrent A" },
      }),
      app.inject({
        method: "POST",
        url: "/v1/metered/summarize",
        headers: buildVoucherHeaders(v1),
        payload: { text: "Concurrent B" },
      }),
    ]);
    const codes = [c1.statusCode, c2.statusCode].sort();
    expect(codes).toEqual([200, 409]);
  });

  it("does not fake settlement for on-chain vaults without matching provider key and skips expired vouchers", async () => {
    srv = await buildServer({
      dbPath: ":memory:",
      vaultContractId: "CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ",
    });
    const { app, config, store } = srv;
    const kp = await generateAgentKeypair();

    // 1. On-chain vault without provider key -> settler reports error and leaves pending
    const onChainRes = await app.inject({
      method: "POST",
      url: "/api/vaults",
      payload: {
        onChainVaultId: 42,
        onChain: true,
        consumer: "GCONSUMERFLUX402TESTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
        providerId: 1,
        signerPubkey: kp.publicKeyHex,
        deposited: "20000",
        maxSpend: "20000",
      },
    });
    expect(onChainRes.statusCode).toBe(201);
    expect(onChainRes.json().vault.id).toBe(42);
    expect(onChainRes.json().vault.on_chain).toBe(1);

    const vOnChain = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: 42n,
        cumulativeAmount: 5_000n,
        nonce: 1n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const callRes = await app.inject({
      method: "POST",
      url: "/v1/metered/summarize",
      headers: buildVoucherHeaders(vOnChain),
      payload: { text: "On-chain vault call" },
    });
    expect(callRes.statusCode).toBe(200);

    // 2. Sandbox vault with an already-expired voucher in DB -> skippedExpired increments
    const sbVault = store.createVault({
      consumer: "GCONSUMERFLUX402TESTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      providerId: 1,
      providerAddress: "GBPROVIDER1FLUX402SUMMARIZERXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      signerPubkey: kp.publicKeyHex,
      deposited: "20000",
      maxSpend: "20000",
    });
    store.recordAcceptedVoucher({
      vaultId: sbVault.id,
      cumulativeAmount: "5000",
      deltaAmount: "5000",
      nonce: 1,
      expiresAt: 1000, // expired in the past
      signature: "00".repeat(64),
      endpoint: "/v1/metered/summarize",
    });

    const settleRes = await app.inject({
      method: "POST",
      url: "/api/settlements/run",
    });
    expect(settleRes.statusCode).toBe(200);
    const body = settleRes.json();
    expect(body.settledVaults).toBe(0);
    expect(body.skippedExpired).toBe(1);
    expect(body.errors.length).toBe(1);
    expect(body.errors[0]).toMatch(/No signing key configured/);
    expect(store.getVault(42)?.settled).toBe("0");
  });
});
