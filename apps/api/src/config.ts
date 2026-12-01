export interface AppConfig {
  port: number;
  dbPath: string;
  sorobanRpcUrl: string;
  vaultContractId: string;
  registryContractId: string;
  domainId: string;
  networkPassphrase: string;
  feeBps: number;
  gracePeriodSecs: number;
  indexerPollMs: number;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: Number(process.env.PORT ?? 4020),
    dbPath: process.env.DB_PATH ?? "./flux402.db",
    sorobanRpcUrl:
      process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org",
    vaultContractId: process.env.VAULT_CONTRACT_ID ?? "",
    registryContractId: process.env.REGISTRY_CONTRACT_ID ?? "",
    domainId:
      process.env.DOMAIN_ID ??
      "464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031",
    networkPassphrase:
      process.env.NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
    feeBps: Number(process.env.FEE_BPS ?? 100), // 1.00%
    gracePeriodSecs: Number(process.env.GRACE_PERIOD_SECS ?? 3600),
    indexerPollMs: Number(process.env.INDEXER_POLL_MS ?? 5000),
    ...overrides,
  };
}
