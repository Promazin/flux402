export interface Provider {
  id: number;
  owner: string;
  payout: string;
  name: string;
  description: string;
  endpoint_base: string;
  upstream_url: string;
  price_per_call: string;
  active: number;
  on_chain: number;
  created_at: number;
}

export interface Vault {
  id: number;
  consumer: string;
  provider_id: number;
  provider_address: string;
  signer_pubkey: string;
  deposited: string;
  settled: string;
  pending_cumulative: string;
  max_spend: string;
  last_nonce: number;
  settled_nonce: number;
  status: "Active" | "Closing" | "Closed";
  unlock_time: number;
  on_chain: number;
  created_at: number;
  updated_at: number;
}

export interface Settlement {
  id: number;
  provider_address: string;
  tx_hash: string;
  voucher_count: number;
  total_delta: string;
  fee_amount: string;
  mode: "soroban" | "sandbox";
  created_at: number;
}

export interface ChainEvent {
  id: number;
  ledger: number;
  contract_id: string;
  event_type: string;
  payload_json: string;
  created_at: number;
}

export interface DashboardStats {
  activeVaults: number;
  totalVaults: number;
  totalCalls: number;
  pendingVouchers: number;
  settlementBatches: number;
  compressionRatio: number;
  totalDepositedStroops: string;
  totalSettledStroops: string;
  totalPendingStroops: string;
  domainId: string;
  networkPassphrase: string;
  tokenSymbol: string;
  registryContractId?: string;
  indexer: {
    mode: "soroban-rpc" | "sandbox";
    running: boolean;
    lastLedger: number;
    vaultContractId: string;
  };
}

export function formatToken(
  stroops: string | number | bigint,
  symbol = "XLM",
): string {
  const n = Number(stroops) / 10_000_000;
  const formatted = n > 0 && n < 0.0001 ? n.toFixed(6) : n.toFixed(4);
  if (symbol === "USDC" || symbol === "EURC") {
    return `$${formatted}`;
  }
  return `${formatted} ${symbol}`;
}

export function formatUsdc(stroops: string | number | bigint): string {
  return formatToken(stroops, "USDC");
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ? JSON.stringify(err.error) : res.statusText);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getStats: () => requestJson<DashboardStats>("/api/stats"),
  getProviders: () => requestJson<{ providers: Provider[] }>("/api/providers"),
  createProvider: (payload: {
    onChainProviderId?: number;
    onChain?: boolean;
    name: string;
    description: string;
    owner: string;
    payout: string;
    endpointBase: string;
    upstreamUrl?: string;
    pricePerCall: string;
  }) =>
    requestJson<{ provider: Provider }>("/api/providers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  setProviderStatus: (id: number, active: boolean) =>
    requestJson<{ provider: Provider }>(`/api/providers/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    }),
  prepareOpenVaultTx: (payload: {
    consumer: string;
    providerId: number;
    signerPubkey: string;
    deposited: string;
    maxSpend: string;
  }) =>
    requestJson<{ xdr: string; networkPassphrase: string }>(
      "/api/tx/prepare-open-vault",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  prepareTopUpTx: (payload: { consumer: string; vaultId: number; amount: string }) =>
    requestJson<{ xdr: string; networkPassphrase: string }>(
      "/api/tx/prepare-topup",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  prepareRequestCloseTx: (payload: { consumer: string; vaultId: number }) =>
    requestJson<{ xdr: string; networkPassphrase: string }>(
      "/api/tx/prepare-request-close",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  prepareFinalizeCloseTx: (payload: { consumer: string; vaultId: number }) =>
    requestJson<{ xdr: string; networkPassphrase: string }>(
      "/api/tx/prepare-finalize-close",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  prepareBatchSettleTx: (providerAddress: string) =>
    requestJson<{ xdr: string; networkPassphrase: string; voucherCount: number }>(
      "/api/tx/prepare-batch-settle",
      {
        method: "POST",
        body: JSON.stringify({ providerAddress }),
      },
    ),
  prepareRegisterProviderTx: (payload: {
    owner: string;
    payout: string;
    metadataUri: string;
    pricePerUnit: string;
  }) =>
    requestJson<{ xdr: string; networkPassphrase: string }>(
      "/api/tx/prepare-register-provider",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  prepareProviderStatusTx: (payload: {
    caller: string;
    providerId: number;
    active: boolean;
  }) =>
    requestJson<{ xdr: string; networkPassphrase: string }>(
      "/api/tx/prepare-provider-status",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  submitSignedTx: (signedXdr: string) =>
    requestJson<{ hash: string; status: string; ledger?: number; returnValue?: unknown }>(
      "/api/tx/submit",
      {
        method: "POST",
        body: JSON.stringify({ signedXdr }),
      },
    ),
  getVaults: () => requestJson<{ vaults: Vault[] }>("/api/vaults"),
  createVault: (payload: {
    onChainVaultId?: number;
    onChain?: boolean;
    consumer: string;
    providerId: number;
    signerPubkey: string;
    deposited: string;
    maxSpend: string;
  }) =>
    requestJson<{ vault: Vault }>("/api/vaults", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  topUpVault: (id: number, amount: string) =>
    requestJson<{ vault: Vault }>(`/api/vaults/${id}/topup`, {
      method: "POST",
      body: JSON.stringify({ amount }),
    }),
  requestCloseVault: (id: number) =>
    requestJson<{ vault: Vault }>(`/api/vaults/${id}/close`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  finalizeCloseVault: (id: number) =>
    requestJson<{ vault: Vault }>(`/api/vaults/${id}/finalize-close`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  getSettlements: () =>
    requestJson<{ settlements: Settlement[] }>("/api/settlements"),
  runBatchSettlement: () =>
    requestJson<{
      settlements: Settlement[];
      settledVaults: number;
      settledVouchers: number;
      totalDeltaStroops: string;
      skippedExpired?: number;
      errors?: string[];
    }>("/api/settlements/run", { method: "POST", body: JSON.stringify({}) }),
  getEvents: () => requestJson<{ events: ChainEvent[] }>("/api/events"),
};
