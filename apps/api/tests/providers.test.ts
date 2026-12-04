import {
  buildVoucherHeaders,
  FLUX402_HEADERS,
  generateAgentKeypair,
  signVoucher,
} from "@flux402/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer, type BuiltServer } from "../src/server.js";

describe("Provider onboarding & dynamic 402 proxy", () => {
  let srv: BuiltServer | null = null;

  afterEach(async () => {
    if (srv) {
      await srv.app.close();
      srv = null;
    }
  });

  it("registers a custom provider, meters /v1/proxy/:id, and respects pause/resume", async () => {
    srv = await buildServer({ dbPath: ":memory:" });
    const { app, config } = srv;

    // 1. Register new provider
    const pRes = await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: {
        name: "Custom Embeddings API",
        description: "Pay-per-call vector embeddings",
        owner: "GBOWNER1234567890",
        payout: "GBPAYOUT1234567890",
        endpointBase: "/v1/custom/embed",
        upstreamUrl: "",
        pricePerCall: "4000",
      },
    });
    expect(pRes.statusCode).toBe(201);
    const { provider } = pRes.json();

    // 2. Open vault for the new provider
    const kp = await generateAgentKeypair();
    const vRes = await app.inject({
      method: "POST",
      url: "/api/vaults",
      payload: {
        consumer: "GCONSUMER1234567890",
        providerId: provider.id,
        signerPubkey: kp.publicKeyHex,
        deposited: "20000",
        maxSpend: "20000",
      },
    });
    const { vault } = vRes.json();

    // 3. Unauthenticated proxy call returns 402 with price 4000
    const unauth = await app.inject({
      method: "POST",
      url: `/v1/proxy/${provider.id}`,
      payload: { input: "hello world" },
    });
    expect(unauth.statusCode).toBe(402);
    expect(unauth.headers[FLUX402_HEADERS.PRICE]).toBe("4000");

    // 4. Signed voucher succeeds on /v1/proxy/:id
    const voucher = await signVoucher(
      {
        domainId: config.domainId,
        vaultId: vault.id,
        cumulativeAmount: 4000n,
        nonce: 1n,
        expiresAt: 0n,
      },
      kp.privateKeyHex,
    );
    const ok = await app.inject({
      method: "POST",
      url: `/v1/proxy/${provider.id}`,
      headers: buildVoucherHeaders(voucher),
      payload: { input: "hello world" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().mode).toBe("sandbox-echo");

    // 5. Pause provider -> subsequent calls return 404
    const pause = await app.inject({
      method: "PATCH",
      url: `/api/providers/${provider.id}/status`,
      payload: { active: false },
    });
    expect(pause.statusCode).toBe(200);
    expect(pause.json().provider.active).toBe(0);

    const pausedCall = await app.inject({
      method: "POST",
      url: `/v1/proxy/${provider.id}`,
      payload: { input: "blocked" },
    });
    expect(pausedCall.statusCode).toBe(404);
  });

  it("blocks SSRF private upstream URLs and enforces ADMIN_API_KEY when configured", async () => {
    srv = await buildServer({ dbPath: ":memory:", adminApiKey: "secret-admin-key" });
    const { app } = srv;

    // Missing admin key -> 401
    const unauth = await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: {
        name: "Blocked Provider",
        description: "Should require admin key",
        owner: "GBOWNER1234567890",
        payout: "GBPAYOUT1234567890",
        endpointBase: "/v1/custom/blocked",
        upstreamUrl: "https://example.com/api",
        pricePerCall: "1000",
      },
    });
    expect(unauth.statusCode).toBe(401);

    // SSRF localhost URL -> 400 even with valid admin key
    const ssrf = await app.inject({
      method: "POST",
      url: "/api/providers",
      headers: { "x-api-key": "secret-admin-key" },
      payload: {
        name: "Local SSRF Provider",
        description: "Attempts localhost SSRF",
        owner: "GBOWNER1234567890",
        payout: "GBPAYOUT1234567890",
        endpointBase: "/v1/custom/ssrf",
        upstreamUrl: "http://127.0.0.1:8080/internal",
        pricePerCall: "1000",
      },
    });
    expect(ssrf.statusCode).toBe(400);
    expect(ssrf.json().error).toMatch(/Blocked private\/local upstream host/i);
  });
});
