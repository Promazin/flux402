import path from "node:path";
import { buildServer } from "./server.js";

function loadEnvFiles(): void {
  if (typeof process.loadEnvFile !== "function") return;
  for (const candidate of [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ]) {
    try {
      process.loadEnvFile(candidate);
      break;
    } catch {
      // Ignore missing .env files
    }
  }
}

async function main() {
  loadEnvFiles();
  const { app, indexer, settler, config } = await buildServer();
  indexer.start();
  settler.startAutoSettler();
  await app.listen({ port: config.port, host: "0.0.0.0" });
  console.log(`Flux402 API listening on http://localhost:${config.port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
