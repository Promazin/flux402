import { buildServer } from "./server.js";

async function main() {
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
