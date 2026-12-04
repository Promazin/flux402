import { describe, expect, it } from "vitest";
import {
  FLUX402_HEADERS,
  Flux402Client,
  generateAgentKeypair,
  parseVoucherHeaders,
  verifyVoucher,
} from "../src/index.js";

describe("Flux402Client HTTP 402 flow", () => {
  it("automatically handles 402 Payment Required, signs cumulative voucher, and retries", async () => {
    const kp = await generateAgentKeypair();
    const domainId = "ef".repeat(32);
    let callCount = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      callCount++;
      const headers = new Headers(init?.headers);
      const parsed = parseVoucherHeaders(headers);

      if (!parsed) {
        return new Response(JSON.stringify({ error: "payment_required" }), {
          status: 402,
          headers: {
            [FLUX402_HEADERS.PRICE]: "5000",
            [FLUX402_HEADERS.DOMAIN_ID]: domainId,
            [FLUX402_HEADERS.PROVIDER]: "GPROVIDER123",
          },
        });
      }

      const valid = await verifyVoucher(parsed, kp.publicKeyHex);
      expect(valid).toBe(true);
      return new Response(JSON.stringify({ ok: true, amount: parsed.cumulativeAmount }), {
        status: 200,
      });
    };

    const client = new Flux402Client({
      vaultId: 1n,
      domainId,
      privateKeyHex: kp.privateKeyHex,
      maxSpend: 8_000n,
      fetchImpl: mockFetch,
    });

    // First call: 402 -> sign 5_000 (nonce 1) -> 200
    const res1 = await client.fetch("https://api.flux402.local/v1/metered/summarize");
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ ok: true, amount: "5000" });
    expect(client.state).toEqual({ cumulativeAmount: 5_000n, nonce: 1n });
    expect(callCount).toBe(2);

    // Second call would reach 10_000 > maxSpend 8_000 -> throws before signing
    await expect(
      client.fetch("https://api.flux402.local/v1/metered/summarize"),
    ).rejects.toThrow(/spend cap exceeded/i);
  });

  it("rejects domainId and provider mismatches", async () => {
    const kp = await generateAgentKeypair();
    const domainId = "ef".repeat(32);

    const wrongDomainFetch: typeof fetch = async () =>
      new Response(null, {
        status: 402,
        headers: {
          [FLUX402_HEADERS.PRICE]: "5000",
          [FLUX402_HEADERS.DOMAIN_ID]: "aa".repeat(32),
          [FLUX402_HEADERS.PROVIDER]: "GPROVIDER123",
        },
      });

    const c1 = new Flux402Client({
      vaultId: 1n,
      domainId,
      privateKeyHex: kp.privateKeyHex,
      fetchImpl: wrongDomainFetch,
    });
    await expect(c1.fetch("https://api.flux402.local/v1/test")).rejects.toThrow(
      /domainId mismatch/i,
    );

    const wrongProviderFetch: typeof fetch = async () =>
      new Response(null, {
        status: 402,
        headers: {
          [FLUX402_HEADERS.PRICE]: "5000",
          [FLUX402_HEADERS.DOMAIN_ID]: domainId,
          [FLUX402_HEADERS.PROVIDER]: "GOTHERPROVIDER",
        },
      });

    const c2 = new Flux402Client({
      vaultId: 1n,
      domainId,
      privateKeyHex: kp.privateKeyHex,
      expectedProvider: "GPROVIDER123",
      fetchImpl: wrongProviderFetch,
    });
    await expect(c2.fetch("https://api.flux402.local/v1/test")).rejects.toThrow(
      /provider mismatch/i,
    );
  });

  it("serializes concurrent fetch calls and does not commit state on failed retry", async () => {
    const kp = await generateAgentKeypair();
    const domainId = "ef".repeat(32);
    const seenNonces: string[] = [];
    let failNextRetry = false;

    const mockFetch: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      const parsed = parseVoucherHeaders(headers);
      if (!parsed) {
        return new Response(null, {
          status: 402,
          headers: {
            [FLUX402_HEADERS.PRICE]: "1000",
            [FLUX402_HEADERS.DOMAIN_ID]: domainId,
            [FLUX402_HEADERS.PROVIDER]: "GPROVIDER123",
          },
        });
      }
      if (failNextRetry) {
        return new Response(JSON.stringify({ error: "upstream_error" }), { status: 502 });
      }
      seenNonces.push(parsed.nonce);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { [FLUX402_HEADERS.RECEIPT_NONCE]: parsed.nonce },
      });
    };

    const client = new Flux402Client({
      vaultId: 1n,
      domainId,
      privateKeyHex: kp.privateKeyHex,
      fetchImpl: mockFetch,
    });

    const [r1, r2, r3] = await Promise.all([
      client.fetch("https://api.flux402.local/v1/a"),
      client.fetch("https://api.flux402.local/v1/b"),
      client.fetch("https://api.flux402.local/v1/c"),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(seenNonces).toEqual(["1", "2", "3"]);
    expect(client.state).toEqual({ cumulativeAmount: 3_000n, nonce: 3n });

    failNextRetry = true;
    const failedRes = await client.fetch("https://api.flux402.local/v1/fail");
    expect(failedRes.status).toBe(502);
    expect(client.state).toEqual({ cumulativeAmount: 3_000n, nonce: 3n });

    client.syncState({ cumulativeAmount: 10_000n, nonce: 10n });
    expect(client.state).toEqual({ cumulativeAmount: 10_000n, nonce: 10n });
  });
});
