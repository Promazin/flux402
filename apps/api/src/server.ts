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

  const app = Fastify({ logger: false });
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
