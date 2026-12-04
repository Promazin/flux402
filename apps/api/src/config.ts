const TESTNET_XLM_SAC =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export interface AppConfig {
  port: number;
  dbPath: string;
  sorobanRpcUrl: string;
  vaultContractId: string;
  registryContractId: string;
  tokenContractId: string;
  tokenSymbol: string;
  domainId: string;
  networkPassphrase: string;
  providerSecretKey: string;
  providerSecretKeys: Record<string, string>;
  adminApiKey: string;
  allowPrivateUpstreams: boolean;
  feeBps: number;
  gracePeriodSecs: number;
  indexerPollMs: number;
  autoSettleIntervalMs: number;
  autoSettleThresholdStroops: string;
  rateLimitMax: number;
}

function parseProviderSecretKeys(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.length > 0) {
          out[k] = v;
        }
      }
      return out;
    }
  } catch {
    // Ignore malformed JSON
  }
  return {};
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const tokenContractId = process.env.TOKEN_CONTRACT_ID ?? "";
  const defaultTokenSymbol =
    tokenContractId === TESTNET_XLM_SAC ? "XLM" : "USDC";

  return {
    port: Number(process.env.PORT ?? 4020),
    dbPath: process.env.DB_PATH ?? "./flux402.db",
    sorobanRpcUrl:
      process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org",
    vaultContractId: process.env.VAULT_CONTRACT_ID ?? "",
    registryContractId: process.env.REGISTRY_CONTRACT_ID ?? "",
    tokenContractId,
    tokenSymbol: process.env.TOKEN_SYMBOL || defaultTokenSymbol,
    domainId:
      process.env.DOMAIN_ID ??
      "464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031",
    networkPassphrase:
      process.env.NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
    providerSecretKey: process.env.PROVIDER_SECRET_KEY ?? "",
    providerSecretKeys: parseProviderSecretKeys(process.env.PROVIDER_SECRET_KEYS),
    adminApiKey: process.env.ADMIN_API_KEY ?? "",
    allowPrivateUpstreams: process.env.ALLOW_PRIVATE_UPSTREAMS === "true",
    feeBps: Number(process.env.FEE_BPS ?? 100),
    gracePeriodSecs: Number(process.env.GRACE_PERIOD_SECS ?? 3600),
    indexerPollMs: Number(process.env.INDEXER_POLL_MS ?? 5000),
    autoSettleIntervalMs: Number(process.env.AUTO_SETTLE_INTERVAL_MS ?? 0),
    autoSettleThresholdStroops:
      process.env.AUTO_SETTLE_THRESHOLD_STROOPS ?? "50000",
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX ?? 120),
    ...overrides,
  };
}
