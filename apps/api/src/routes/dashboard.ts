import { buildOpenVaultTx, submitSignedTx } from "@flux402/sdk/soroban";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { FluxStore } from "../db.js";
import type { SorobanIndexer } from "../indexer.js";
import type { BatchSettler } from "../settler.js";

const CreateProviderSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().min(2).max(280),
  owner: z.string().min(4),
  payout: z.string().min(4),
  endpointBase: z.string().min(2).startsWith("/"),
  upstreamUrl: z.string().url().optional().or(z.literal("")),
  pricePerCall: z.string().regex(/^\d+$/),
});

const PrepareOpenVaultSchema = z.object({
  consumer: z.string().min(10),
  providerId: z.number().int().positive(),
  signerPubkey: z.string().regex(/^[0-9a-fA-F]{64}$/),
  deposited: z.string().regex(/^\d+$/),
  maxSpend: z.string().regex(/^\d+$/),
});

const CreateVaultSchema = z.object({
  consumer: z.string().min(4),
  providerId: z.number().int().positive(),
  signerPubkey: z.string().regex(/^[0-9a-fA-F]{64}$/),
  deposited: z.string().regex(/^\d+$/),
  maxSpend: z.string().regex(/^\d+$/),
});

const TopUpSchema = z.object({
  amount: z.string().regex(/^\d+$/),
});

export function registerDashboardRoutes(
  app: FastifyInstance,
  store: FluxStore,
  indexer: SorobanIndexer,
  settler: BatchSettler,
  config: AppConfig,
): void {
  app.get("/api/health", async () => ({
    status: "ok",
    protocol: "flux402/v1",
    domainId: config.domainId,
    networkPassphrase: config.networkPassphrase,
    indexer: indexer.getStatus(),
  }));

  app.get("/api/stats", async () => ({
    ...store.getStats(),
    domainId: config.domainId,
    networkPassphrase: config.networkPassphrase,
    indexer: indexer.getStatus(),
  }));

  app.get("/api/providers", async () => ({
    providers: store.listProviders(),
  }));

  app.post("/api/providers", async (request, reply) => {
    const parsed = CreateProviderSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    try {
      const provider = store.createProvider(parsed.data);
      return reply.code(201).send({ provider });
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : "Failed to create provider",
      });
    }
  });

  app.patch("/api/providers/:id/status", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = request.body as { active?: boolean } | undefined;
    if (typeof body?.active !== "boolean") {
      return reply.code(400).send({ error: "Provide { active: boolean }" });
    }
    const updated = store.setProviderStatus(id, body.active);
    if (!updated) return reply.code(404).send({ error: "Provider not found" });
    return { provider: updated };
  });

  app.post("/api/tx/prepare-open-vault", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const parsed = PrepareOpenVaultSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const provider = store.getProviderById(parsed.data.providerId);
    if (!provider) return reply.code(404).send({ error: "Provider not found" });

    const prepared = await buildOpenVaultTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      consumer: parsed.data.consumer,
      provider: provider.payout,
      signerPubkeyHex: parsed.data.signerPubkey,
      deposit: parsed.data.deposited,
      maxSpend: parsed.data.maxSpend,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/submit", async (request, reply) => {
    const body = request.body as { signedXdr?: string } | undefined;
    if (!body?.signedXdr) {
      return reply.code(400).send({ error: "Provide { signedXdr: string }" });
    }
    const result = await submitSignedTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      signedXdr: body.signedXdr,
    });
    return result;
  });

  app.get("/api/vaults", async () => ({
    vaults: store.listVaults(),
  }));

  app.post("/api/vaults", async (request, reply) => {
    const parsed = CreateVaultSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const provider = store.getProviderById(parsed.data.providerId);
    if (!provider) {
      return reply.code(404).send({ error: "Provider not found" });
    }
    const deposit = BigInt(parsed.data.deposited);
    const maxSpend = BigInt(parsed.data.maxSpend);
    if (deposit <= 0n || maxSpend < deposit) {
      return reply
        .code(400)
        .send({ error: "deposited must be > 0 and maxSpend >= deposited" });
    }

    const vault = store.createVault({
      consumer: parsed.data.consumer,
      providerId: provider.id,
      providerAddress: provider.payout,
      signerPubkey: parsed.data.signerPubkey.toLowerCase(),
      deposited: parsed.data.deposited,
      maxSpend: parsed.data.maxSpend,
    });

    indexer.recordLocalEvent("vault:open", {
      vaultId: vault.id,
      consumer: vault.consumer,
      provider: vault.provider_address,
      deposited: vault.deposited,
      maxSpend: vault.max_spend,
    });

    return reply.code(201).send({ vault });
  });

  app.post("/api/vaults/:id/topup", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const parsed = TopUpSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const existing = store.getVault(id);
    if (!existing) return reply.code(404).send({ error: "Vault not found" });
    if (existing.status !== "Active") {
      return reply.code(400).send({ error: "Vault is not active" });
    }

    const vault = store.topUpVault(id, BigInt(parsed.data.amount));
    indexer.recordLocalEvent("vault:topup", {
      vaultId: id,
      amount: parsed.data.amount,
      newDeposited: vault.deposited,
    });
    return { vault };
  });

  app.post("/api/vaults/:id/close", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = store.getVault(id);
    if (!existing) return reply.code(404).send({ error: "Vault not found" });
    if (existing.status !== "Active") {
      return reply.code(400).send({ error: "Vault is not active" });
    }

    const vault = store.requestCloseVault(id, config.gracePeriodSecs);
    indexer.recordLocalEvent("vault:closing", {
      vaultId: id,
      unlockTime: vault.unlock_time,
    });
    return { vault };
  });

  app.get("/api/vouchers", async () => ({
    vouchers: store.listVouchers(50),
  }));

  app.get("/api/settlements", async () => ({
    settlements: store.listSettlements(50),
  }));

  app.post("/api/settlements/run", async () => {
    return settler.settleAllPending();
  });

  app.get("/api/events", async () => ({
    events: store.listEvents(50),
  }));
}
