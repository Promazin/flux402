import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { loadConfig, type AppConfig } from "./config.js";
import { FluxStore } from "./db.js";
import { SorobanIndexer } from "./indexer.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerMeteredRoutes } from "./routes/metered.js";
import { BatchSettler } from "./settler.js";

export interface BuiltServer {
  app: FastifyInstance;
  store: FluxStore;
  indexer: SorobanIndexer;
  settler: BatchSettler;
  config: AppConfig;
}

export async function buildServer(
  overrides: Partial<AppConfig> = {},
): Promise<BuiltServer> {
  const config = loadConfig(overrides);
  const store = new FluxStore(config.dbPath);
  const indexer = new SorobanIndexer(store, config);
  const settler = new BatchSettler(store, indexer, config);

  const app = Fastify({ logger: false, trustProxy: true });
  const rateHits = new Map<string, { count: number; resetAt: number }>();

  app.addHook("onRequest", async (request, reply) => {
    if (config.rateLimitMax <= 0) return;
    const ip = request.ip || "local";
    const now = Date.now();
    if (rateHits.size > 1000) {
      for (const [k, v] of rateHits.entries()) {
        if (now > v.resetAt) rateHits.delete(k);
      }
    }
    const entry = rateHits.get(ip);
    if (!entry || now > entry.resetAt) {
      rateHits.set(ip, { count: 1, resetAt: now + 60_000 });
      return;
    }
    entry.count++;
    if (entry.count > config.rateLimitMax) {
      return reply.code(429).send({ error: "Rate limit exceeded" });
    }
  });
  await app.register(cors, {
    origin: true,
    exposedHeaders: [
      "x-flux402-price",
      "x-flux402-domain-id",
      "x-flux402-provider",
      "x-flux402-remaining",
      "x-flux402-receipt-nonce",
    ],
  });

  registerMeteredRoutes(app, store, config);
  registerDashboardRoutes(app, store, indexer, settler, config);

  app.addHook("onClose", async () => {
    settler.stopAutoSettler();
    indexer.stop();
    store.close();
  });

  return { app, store, indexer, settler, config };
}
