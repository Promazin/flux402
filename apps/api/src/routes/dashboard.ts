import type { SignedVoucher } from "@flux402/sdk";
import {
  buildBatchSettleTx,
  buildFinalizeCloseTx,
  buildOpenVaultTx,
  buildProviderCloseTx,
  buildRegisterProviderTx,
  buildRequestCloseTx,
  buildSetProviderStatusTx,
  buildTopUpTx,
  buildUpdateSpendCapTx,
  submitSignedTx,
} from "@flux402/sdk/soroban";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { FluxStore, VoucherRow } from "../db.js";
import type { SorobanIndexer } from "../indexer.js";
import type { BatchSettler } from "../settler.js";
import { assertSafeUpstreamUrl } from "./metered.js";

const CreateProviderSchema = z.object({
  onChainProviderId: z.number().int().positive().optional(),
  onChain: z.boolean().optional(),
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
  onChainVaultId: z.number().int().positive().optional(),
  onChain: z.boolean().optional(),
  consumer: z.string().min(4),
  providerId: z.number().int().positive(),
  signerPubkey: z.string().regex(/^[0-9a-fA-F]{64}$/),
  deposited: z.string().regex(/^\d+$/),
  maxSpend: z.string().regex(/^\d+$/),
});

const TopUpSchema = z.object({
  amount: z.string().regex(/^\d+$/),
});

const UpdateSpendCapSchema = z.object({
  maxSpend: z.string().regex(/^\d+$/),
});

function serializeReturnValue(val: unknown): unknown {
  if (typeof val === "bigint") return val.toString();
  if (val instanceof Uint8Array) return Buffer.from(val).toString("hex");
  if (Array.isArray(val)) return val.map(serializeReturnValue);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeReturnValue(v);
    }
    return out;
  }
  return val;
}

export function registerDashboardRoutes(
  app: FastifyInstance,
  store: FluxStore,
  indexer: SorobanIndexer,
  settler: BatchSettler,
  config: AppConfig,
): void {
  const requireAdminAuth = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> => {
    if (!config.adminApiKey) return;
    const apiKey = request.headers["x-api-key"];
    const authHeader = request.headers.authorization;
    const bearer =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : undefined;
    if (apiKey !== config.adminApiKey && bearer !== config.adminApiKey) {
      return reply.code(401).send({ error: "unauthorized_admin_api_key" });
    }
  };

  app.get("/api/health", async () => ({
    status: "ok",
    protocol: "flux402/v1",
    domainId: config.domainId,
    networkPassphrase: config.networkPassphrase,
    tokenSymbol: config.tokenSymbol,
    registryContractId: config.registryContractId,
    indexer: indexer.getStatus(),
  }));

  app.get("/api/stats", async () => ({
    ...store.getStats(),
    domainId: config.domainId,
    networkPassphrase: config.networkPassphrase,
    tokenSymbol: config.tokenSymbol,
    registryContractId: config.registryContractId,
    indexer: indexer.getStatus(),
  }));

  app.get("/api/providers", async () => ({
    providers: store.listProviders(),
  }));

  app.post(
    "/api/providers",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
      const parsed = CreateProviderSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      if (parsed.data.upstreamUrl) {
        try {
          assertSafeUpstreamUrl(
            parsed.data.upstreamUrl,
            config.allowPrivateUpstreams,
          );
        } catch (err) {
          return reply.code(400).send({
            error: err instanceof Error ? err.message : "Invalid upstreamUrl",
          });
        }
      }
      try {
        const provider = store.createProvider({
          id: parsed.data.onChainProviderId,
          onChain: parsed.data.onChain,
          owner: parsed.data.owner,
          payout: parsed.data.payout,
          name: parsed.data.name,
          description: parsed.data.description,
          endpointBase: parsed.data.endpointBase,
          upstreamUrl: parsed.data.upstreamUrl,
          pricePerCall: parsed.data.pricePerCall,
        });
        return reply.code(201).send({ provider });
      } catch (err) {
        return reply.code(409).send({
          error: err instanceof Error ? err.message : "Failed to create provider",
        });
      }
    },
  );

  app.patch(
    "/api/providers/:id/status",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      const body = request.body as { active?: boolean } | undefined;
      if (typeof body?.active !== "boolean") {
        return reply.code(400).send({ error: "Provide { active: boolean }" });
      }
      const updated = store.setProviderStatus(id, body.active);
      if (!updated) return reply.code(404).send({ error: "Provider not found" });
      return { provider: updated };
    },
  );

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

  app.post("/api/tx/prepare-topup", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const body = request.body as {
      consumer?: string;
      vaultId?: number;
      amount?: string;
    };
    if (!body?.consumer || !body?.vaultId || !body?.amount) {
      return reply.code(400).send({ error: "Provide consumer, vaultId, and amount" });
    }
    const prepared = await buildTopUpTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      consumer: body.consumer,
      vaultId: body.vaultId,
      amount: body.amount,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/prepare-update-spend-cap", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const body = request.body as {
      consumer?: string;
      vaultId?: number;
      maxSpend?: string;
    };
    if (!body?.consumer || !body?.vaultId || !body?.maxSpend) {
      return reply.code(400).send({ error: "Provide consumer, vaultId, and maxSpend" });
    }
    const prepared = await buildUpdateSpendCapTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      consumer: body.consumer,
      vaultId: body.vaultId,
      newMaxSpend: body.maxSpend,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/prepare-request-close", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const body = request.body as { consumer?: string; vaultId?: number };
    if (!body?.consumer || !body?.vaultId) {
      return reply.code(400).send({ error: "Provide consumer and vaultId" });
    }
    const prepared = await buildRequestCloseTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      consumer: body.consumer,
      vaultId: body.vaultId,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/prepare-finalize-close", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const body = request.body as { consumer?: string; vaultId?: number };
    if (!body?.consumer || !body?.vaultId) {
      return reply.code(400).send({ error: "Provide consumer and vaultId" });
    }
    const prepared = await buildFinalizeCloseTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      consumer: body.consumer,
      vaultId: body.vaultId,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/prepare-provider-close", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const body = request.body as { provider?: string; vaultId?: number };
    if (!body?.provider || !body?.vaultId) {
      return reply.code(400).send({ error: "Provide provider and vaultId" });
    }
    const prepared = await buildProviderCloseTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      provider: body.provider,
      vaultId: body.vaultId,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/prepare-batch-settle", async (request, reply) => {
    if (!config.vaultContractId) {
      return reply.code(400).send({ error: "VAULT_CONTRACT_ID is not configured" });
    }
    const body = request.body as { providerAddress?: string };
    if (!body?.providerAddress) {
      return reply.code(400).send({ error: "Provide providerAddress" });
    }

    const now = Math.floor(Date.now() / 1000);
    const vaults = store
      .listVaults()
      .filter(
        (v) =>
          v.on_chain === 1 &&
          v.provider_address === body.providerAddress &&
          v.status !== "Closed" &&
          BigInt(v.pending_cumulative) > BigInt(v.settled),
      );

    const vouchers: SignedVoucher[] = [];
    for (const v of vaults) {
      const latest = store.db
        .prepare(
          `SELECT * FROM vouchers
           WHERE vault_id = ? AND settled_tx_hash IS NULL
             AND (expires_at = 0 OR expires_at > ?)
           ORDER BY nonce DESC LIMIT 1`,
        )
        .get(v.id, now) as unknown as VoucherRow | undefined;
      if (latest) {
        vouchers.push({
          domainId: config.domainId,
          vaultId: String(latest.vault_id),
          cumulativeAmount: latest.cumulative_amount,
          nonce: String(latest.nonce),
          expiresAt: String(latest.expires_at),
          signature: latest.signature,
        });
      }
    }

    if (vouchers.length === 0) {
      return reply.code(400).send({
        error: "No unexpired pending on-chain vouchers for this provider",
      });
    }

    const prepared = await buildBatchSettleTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      vaultContractId: config.vaultContractId,
      provider: body.providerAddress,
      vouchers,
    });
    return {
      xdr: prepared.xdr,
      networkPassphrase: config.networkPassphrase,
      voucherCount: vouchers.length,
    };
  });

  app.post("/api/tx/prepare-register-provider", async (request, reply) => {
    if (!config.registryContractId) {
      return reply.code(400).send({ error: "REGISTRY_CONTRACT_ID is not configured" });
    }
    const body = request.body as {
      owner?: string;
      payout?: string;
      metadataUri?: string;
      pricePerUnit?: string;
    };
    if (!body?.owner || !body?.payout || !body?.metadataUri || !body?.pricePerUnit) {
      return reply.code(400).send({
        error: "Provide owner, payout, metadataUri, and pricePerUnit",
      });
    }
    const prepared = await buildRegisterProviderTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      registryContractId: config.registryContractId,
      owner: body.owner,
      payout: body.payout,
      metadataUri: body.metadataUri,
      pricePerUnit: body.pricePerUnit,
    });
    return { xdr: prepared.xdr, networkPassphrase: config.networkPassphrase };
  });

  app.post("/api/tx/prepare-provider-status", async (request, reply) => {
    if (!config.registryContractId) {
      return reply.code(400).send({ error: "REGISTRY_CONTRACT_ID is not configured" });
    }
    const body = request.body as {
      caller?: string;
      providerId?: number;
      active?: boolean;
    };
    if (!body?.caller || !body?.providerId || typeof body?.active !== "boolean") {
      return reply.code(400).send({ error: "Provide caller, providerId, and active" });
    }
    const prepared = await buildSetProviderStatusTx({
      rpcUrl: config.sorobanRpcUrl,
      networkPassphrase: config.networkPassphrase,
      registryContractId: config.registryContractId,
      caller: body.caller,
      providerId: body.providerId,
      active: body.active,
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
    return {
      ...result,
      returnValue: serializeReturnValue(result.returnValue),
    };
  });

  app.get("/api/vaults", async () => ({
    vaults: store.listVaults(),
  }));

  app.post(
    "/api/vaults",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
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
        id: parsed.data.onChainVaultId,
        onChain: parsed.data.onChain,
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
        onChain: vault.on_chain === 1,
      });

      return reply.code(201).send({ vault });
    },
  );

  app.post(
    "/api/vaults/:id/topup",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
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
    },
  );

  app.patch(
    "/api/vaults/:id/spend-cap",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      const parsed = UpdateSpendCapSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const existing = store.getVault(id);
      if (!existing) return reply.code(404).send({ error: "Vault not found" });
      if (existing.status === "Closed") {
        return reply.code(400).send({ error: "Vault is closed" });
      }
      if (BigInt(parsed.data.maxSpend) < BigInt(existing.settled)) {
        return reply.code(400).send({ error: "maxSpend must be >= settled" });
      }
      const vault = store.updateVaultSpendCap(id, parsed.data.maxSpend);
      return { vault };
    },
  );

  app.post(
    "/api/vaults/:id/close",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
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
    },
  );

  app.post(
    "/api/vaults/:id/finalize-close",
    { preHandler: requireAdminAuth },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      const existing = store.getVault(id);
      if (!existing) return reply.code(404).send({ error: "Vault not found" });
      if (existing.status === "Closed") {
        return { vault: existing };
      }
      const now = Math.floor(Date.now() / 1000);
      if (existing.status === "Closing" && now < existing.unlock_time) {
        return reply.code(400).send({ error: "Grace period not elapsed" });
      }
      const vault = store.finalizeCloseVault(id);
      indexer.recordLocalEvent("vault:closed", {
        vaultId: id,
        settled: vault.settled,
      });
      return { vault };
    },
  );

  app.get("/api/vouchers", async () => ({
    vouchers: store.listVouchers(50),
  }));

  app.get("/api/settlements", async () => ({
    settlements: store.listSettlements(50),
  }));

  app.post(
    "/api/settlements/run",
    { preHandler: requireAdminAuth },
    async () => settler.settleAllPending(),
  );

  app.get("/api/events", async () => ({
    events: store.listEvents(50),
  }));
}
