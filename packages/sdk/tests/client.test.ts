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
});
