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
  indexer: {
    mode: "soroban-rpc" | "sandbox";
    running: boolean;
    lastLedger: number;
    vaultContractId: string;
  };
}

export function formatUsdc(stroops: string | number | bigint): string {
  const n = Number(stroops) / 10_000_000;
  if (n > 0 && n < 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toFixed(4)}`;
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
  submitSignedTx: (signedXdr: string) =>
    requestJson<{ hash: string; status: string; ledger?: number }>(
      "/api/tx/submit",
      {
        method: "POST",
        body: JSON.stringify({ signedXdr }),
      },
    ),
  getVaults: () => requestJson<{ vaults: Vault[] }>("/api/vaults"),
  createVault: (payload: {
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
  getSettlements: () =>
    requestJson<{ settlements: Settlement[] }>("/api/settlements"),
  runBatchSettlement: () =>
    requestJson<{
      settlements: Settlement[];
      settledVaults: number;
      settledVouchers: number;
      totalDeltaStroops: string;
    }>("/api/settlements/run", { method: "POST", body: JSON.stringify({}) }),
  getEvents: () => requestJson<{ events: ChainEvent[] }>("/api/events"),
};
