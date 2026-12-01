# Flux402

**Sub-Cent Pay-Per-Call API & Autonomous AI Agent Settlement Rail on Stellar / Soroban**

[![Soroban SDK 28](https://img.shields.io/badge/Soroban%20SDK-28.0.0-7c3aed?style=flat-square)](https://developers.stellar.org/docs/build/smart-contracts)
[![Stellar Testnet](https://img.shields.io/badge/Stellar-Testnet%20Live-10b981?style=flat-square)](https://lab.stellar.org/r/testnet/contract/CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ)
[![Node.js >=22](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?style=flat-square)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](#license)

Flux402 eliminates the micro-payment bottleneck for APIs, data feeds, and autonomous AI agents. Traditional payment rails ($0.30 + 2.9% card minimums) make **$0.0002 – $0.005 per-call pricing** economically impossible, and autonomous AI agents cannot hold credit cards or pass KYC per endpoint.

Flux402 combines **HTTP `402 Payment Required`**, **80-byte cumulative Ed25519 off-chain vouchers**, and **Soroban smart contracts** on Stellar so thousands of sub-cent API calls execute with sub-millisecond off-chain verification and settle in a single ~5-second on-chain `batch_settle` transaction.

---

## Table of Contents

- [Why Flux402 on Stellar / Soroban](#why-flux402-on-stellar--soroban)
- [System Architecture](#system-architecture)
- [Monorepo Structure](#monorepo-structure)
- [Live Stellar Testnet Deployment](#live-stellar-testnet-deployment)
- [Soroban Smart Contract Reference](#soroban-smart-contract-reference)
  - [`provider-registry`](#provider-registry)
  - [`meter-vault`](#meter-vault)
- [Canonical 80-Byte Voucher Binary Specification](#canonical-80-byte-voucher-binary-specification)
- [HTTP 402 Wire Protocol](#http-402-wire-protocol)
- [TypeScript SDK (`@flux402/sdk`)](#typescript-sdk-flux402sdk)
- [Backend Gateway & Dynamic 402 Proxy (`@flux402/api`)](#backend-gateway--dynamic-402-proxy-flux402api)
- [Configuration & Environment Variables](#configuration--environment-variables)
- [Local Development & Testing](#local-development--testing)
- [Docker Compose (Production)](#docker-compose-production)
- [Security Model & Threat Mitigations](#security-model--threat-mitigations)
- [License](#license)

---

## Why Flux402 on Stellar / Soroban

| Challenge | Traditional Rails (Cards / Wires) | Flux402 on Stellar / Soroban |
| :--- | :--- | :--- |
| **Minimum viable charge** | ~$0.50 (2.9% + $0.30 eats sub-cent calls) | **$0.0001 – $0.0005** per call (7-decimal stroops) |
| **Autonomous AI agents** | Cannot hold credit cards; require API keys + billing dashboards | **Ed25519 agent keypair** signs vouchers up to a consumer-enforced `max_spend` cap |
| **On-chain throughput** | 1 tx per payment doesn't scale to high-frequency APIs | **Cumulative vouchers**: 1,000 off-chain calls compress into **1** `batch_settle` call |
| **Finality & settlement** | 2–7 days + chargeback risk | **~5 seconds**, irrevocable, zero chargebacks |
| **Unilateral exit** | Custodial lock-in | **Grace-period `request_close` -> `finalize_close`** refunds unused balance |

---

## System Architecture

### End-to-End Payment & Settlement Flow

```mermaid
flowchart LR
    Agent["AI Agent / @flux402/sdk"] -->|"1. GET/POST /v1/metered/* or /v1/proxy/:id"| GW["Flux402 HTTP 402 Gateway"]
    GW -->|"2. 402 Payment Required + Price & Domain ID"| Agent
    Agent -->|"3. Sign 80B Ed25519 Cumulative Voucher + Retry"| GW
    GW -->|"4. Verify sig, nonce & cap -> 200 OK + Receipt Headers"| Agent
    GW -->|"Persist highest-nonce voucher"| DB[("SQLite (node:sqlite WAL)")]
    Settler["BatchSettler Worker"] -->|"5. batch_settle(provider, vouchers)"| MV["Soroban: meter-vault"]
    MV -->|"6. Payout (delta - fee) & Protocol Fee"| Payout["Provider & Treasury"]
    Indexer["Soroban Event Indexer"] -->|"7. Poll getEvents & decode XDR ScVal"| MV
    Indexer --> DB
    Web["React 19 + Tailwind Dashboard + Freighter"] <-->|"REST /api/*"| GW
```

### Vault Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Active : open_vault(consumer, provider, pubkey, deposit, max_spend)
    Active --> Active : top_up / update_spend_cap / settle_voucher
    Active --> Closing : request_close() -> unlock_time = now + grace_period
    Closing --> Closing : settle_voucher() (valid in-flight vouchers allowed)
    Closing --> Closed : finalize_close() after unlock_time -> refund remainder
    Active --> Closed : provider_close() -> instant refund
    Closing --> Closed : provider_close() -> instant refund
```

---

## Monorepo Structure

```text
flux402/
├── Cargo.toml                          # Rust workspace (soroban-sdk 28.0.0, release WASM profile)
├── package.json                        # pnpm workspace root scripts
├── pnpm-workspace.yaml                 # packages/*, apps/*
├── tsconfig.base.json                  # Strict ES2023 TypeScript base config
├── .env.example                        # Ready-to-use Stellar Testnet configuration
├── .github/workflows/ci.yml            # CI: cargo test, wasm32v1-none build, pnpm test & build
├── Dockerfile.api                      # Multi-stage Node 24 production image for @flux402/api
├── Dockerfile.web                      # Multi-stage Vite build + Nginx reverse proxy for @flux402/web
├── nginx.conf                          # Proxies /api/* and /v1/* to api:4020
├── docker-compose.yml                  # Full-stack production orchestration with SQLite volume
├── scripts/
│   └── deploy-testnet.sh               # Builds, deploys, and initializes both contracts on Testnet
├── contracts/
│   ├── provider-registry/              # Soroban contract: API provider registry & pricing
│   │   └── src/{lib.rs, types.rs, errors.rs, events.rs, test.rs}
│   └── meter-vault/                    # Soroban contract: Metered vaults, Ed25519 vouchers & batching
│       └── src/{lib.rs, types.rs, errors.rs, events.rs, voucher.rs, test.rs}
├── packages/
│   └── sdk/                            # @flux402/sdk (+ @flux402/sdk/soroban subpath)
│       ├── src/{index.ts, types.ts, voucher.ts, headers.ts, client.ts, soroban.ts}
│       └── tests/{voucher.test.ts, client.test.ts, soroban.test.ts}
└── apps/
    ├── api/                            # @flux402/api: Fastify 402 gateway, SQLite, indexer, settler
    │   ├── src/{index.ts, server.ts, config.ts, db.ts, indexer.ts, settler.ts}
    │   ├── src/middleware/flux402.ts   # HTTP 402 enforcement & Ed25519 voucher verification
    │   ├── src/routes/{metered.ts, dashboard.ts}
    │   └── tests/{gateway.test.ts, indexer.test.ts, providers.test.ts}
    └── web/                            # @flux402/web: React 19 + Vite + Tailwind v4 dashboard
        └── src/{App.tsx, lib/api.ts, lib/wallet.ts, components/...}
```

---

## Live Stellar Testnet Deployment

Both Soroban contracts are deployed and initialized on **Stellar Testnet**:

| Component | Identifier / Address | Explorer |
| :--- | :--- | :--- |
| **`provider-registry`** | `CAHOKCSACB6ZN7UPZTSBWYBFCEWD3IZWV57FRJZN7JLR7PI5LYNHRFRO` | [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CAHOKCSACB6ZN7UPZTSBWYBFCEWD3IZWV57FRJZN7JLR7PI5LYNHRFRO) |
| **`meter-vault`** | `CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ` | [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ) |
| **Token (Native XLM SAC)** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | — |
| **Domain ID (`domain_id`)** | `464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031` | ASCII: `FLUX402_STELLAR_TESTNET_V1_00001` |

Verify live on-chain config using the Stellar CLI:

```bash
stellar contract invoke \
  --id CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ \
  --source alice \
  --network testnet \
  -- get_config
```

---

## Soroban Smart Contract Reference

Both contracts target `soroban-sdk = "28.0.0"` (`wasm32v1-none`), use `#[contractevent]` for typed event emission, and automatically extend instance and persistent storage TTLs on writes.

### `provider-registry`

Source: [contracts/provider-registry/src/lib.rs](contracts/provider-registry/src/lib.rs)

| Function | Auth | Description |
| :--- | :--- | :--- |
| `initialize(admin)` | `admin` | Sets the registry admin and initializes sequential provider IDs starting at `1`. Rejects double initialization. |
| `register_provider(owner, payout, metadata_uri, price_per_unit)` | `owner` | Registers a provider (`price_per_unit > 0`) and returns `provider_id: u64`. |
| `update_provider(provider_id, payout, metadata_uri, price_per_unit)` | `provider.owner` | Updates payout address, metadata URI, and unit price. |
| `set_provider_status(caller, provider_id, active)` | `owner` or `admin` | Pauses or reactivates a provider. |
| `get_provider(provider_id)` | Read-only | Returns the `Provider` struct. |
| `is_active(provider_id)` | Read-only | Returns `bool` indicating whether the provider exists and is active. |
| `provider_count()` | Read-only | Returns total registered providers. |

**Events:** `ProviderRegistered` (`["reg", "new"]`), `ProviderUpdated` (`["reg", "upd"]`), `ProviderStatusChanged` (`["reg", "status"]`).

### `meter-vault`

Source: [contracts/meter-vault/src/lib.rs](contracts/meter-vault/src/lib.rs)

| Function | Auth | Description |
| :--- | :--- | :--- |
| `initialize(admin, token, treasury, fee_bps, grace_period_secs, domain_id)` | `admin` | Configures settlement token, fee treasury (`fee_bps <= 1000`, i.e. max 10%), grace period, and 32-byte `domain_id`. |
| `open_vault(consumer, provider, signer_pubkey, deposit, max_spend)` | `consumer` | Transfers `deposit` tokens into the vault, binds the agent's 32-byte Ed25519 `signer_pubkey`, enforces `max_spend >= deposit`, and returns `vault_id: u64`. |
| `top_up(vault_id, amount)` | `vault.consumer` | Transfers additional tokens into an `Active` vault. |
| `update_spend_cap(vault_id, new_max_spend)` | `vault.consumer` | Adjusts `max_spend` (`new_max_spend >= vault.settled`). |
| `settle_voucher(voucher)` | `vault.provider` | Verifies expiry, strictly monotonic `nonce` & `cumulative_amount`, deposit/cap bounds, and 80-byte Ed25519 signature; transfers `delta - fee` to provider and `fee` to treasury; returns `delta`. |
| `batch_settle(provider, vouchers)` | `provider` | Atomically settles a `Vec<Voucher>` across multiple vaults belonging to `provider` in a single transaction; returns `total_delta`. |
| `request_close(vault_id)` | `vault.consumer` | Transitions vault from `Active` to `Closing` and sets `unlock_time = now + grace_period_secs`. |
| `finalize_close(vault_id)` | `vault.consumer` | After `now >= unlock_time`, refunds `deposited - settled` to `consumer` and marks vault `Closed`. |
| `provider_close(vault_id)` | `vault.provider` | Cooperatively closes an `Active` or `Closing` vault immediately and refunds `deposited - settled` to `consumer`. |
| `get_vault` / `get_config` / `get_domain_id` / `vault_count` / `remaining_balance` | Read-only | Inspect vault state, global config, and remaining unsettled balance. |

**Events:** `VaultOpened` (`["vault", "open"]`), `VaultToppedUp` (`["vault", "topup"]`), `VoucherSettled` (`["vault", "settle"]`), `CloseRequested` (`["vault", "closing"]`), `VaultClosed` (`["vault", "closed"]`).

---

## Canonical 80-Byte Voucher Binary Specification

Both Rust ([voucher.rs](contracts/meter-vault/src/voucher.rs)) and TypeScript ([voucher.ts](packages/sdk/src/voucher.ts)) serialize vouchers into an identical **80-byte big-endian payload** before Ed25519 signing and on-chain `env.crypto().ed25519_verify` verification:

| Byte Offset | Length | Type | Field | Description |
| :--- | :--- | :--- | :--- | :--- |
| `0..8` | 8 bytes | ASCII | `magic` | Fixed magic prefix `"FLUX402V"` (`0x464c555834303256`) |
| `8..40` | 32 bytes | `BytesN<32>` | `domain_id` | Binds voucher to specific network + `meter-vault` deployment |
| `40..48` | 8 bytes | `u64` BE | `vault_id` | Target vault ID |
| `48..64` | 16 bytes | `i128` BE | `cumulative_amount` | Total cumulative stroops authorized so far (two's complement) |
| `64..72` | 8 bytes | `u64` BE | `nonce` | Strictly monotonic sequence number (`nonce > vault.last_nonce`) |
| `72..80` | 8 bytes | `u64` BE | `expires_at` | Unix timestamp in seconds (`0` = no expiry) |

The **64-byte raw Ed25519 signature** is computed directly over these 80 bytes. Both `contracts/meter-vault/src/test.rs` and `packages/sdk/tests/voucher.test.ts` assert the exact same deterministic test vector (`domain_id = 0xab * 32`, `vault_id = 1`, `cumulative_amount = 50_000`, `nonce = 3`, `expires_at = 1_800_000_000`).

---

## HTTP 402 Wire Protocol

### 1. Unauthenticated Request -> `402 Payment Required`

```http
POST /v1/metered/summarize HTTP/1.1
Content-Type: application/json

{"text": "Stellar Soroban enables sub-cent AI agent settlement."}
```

```http
HTTP/1.1 402 Payment Required
X-Flux402-Price: 5000
X-Flux402-Domain-Id: 464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031
X-Flux402-Provider: GBPROVIDER1FLUX402SUMMARIZERXXXXXXXXXXXXXXXXXXXXXXXXXXXX

{
  "error": "payment_required",
  "protocol": "flux402/v1",
  "endpoint": "/v1/metered/summarize",
  "priceStroops": "5000"
}
```

### 2. Signed Retry -> `200 OK` + Receipt Headers

```http
POST /v1/metered/summarize HTTP/1.1
X-Flux402-Vault-Id: 1
X-Flux402-Amount: 5000
X-Flux402-Nonce: 1
X-Flux402-Expires: 1796130000
X-Flux402-Signature: <128-char-hex-ed25519-signature>
X-Flux402-Domain-Id: 464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031
```

```http
HTTP/1.1 200 OK
X-Flux402-Receipt-Nonce: 1
X-Flux402-Remaining: 245000
```

---

## TypeScript SDK (`@flux402/sdk`)

`@flux402/sdk` ships two entrypoints:
- **`@flux402/sdk`** — Browser & Node-safe voucher codec, Ed25519 keypair/signing (`@noble/ed25519`), HTTP 402 header helpers, and `Flux402Client` (zero Node polyfills required).
- **`@flux402/sdk/soroban`** — Server/CLI Soroban transaction builders (`voucherToScVal`, `buildOpenVaultTx`, `buildBatchSettleTx`, `submitSignedTx`) powered by `@stellar/stellar-sdk`.

### Auto-Paying AI Agent Client

```ts
import { Flux402Client, generateAgentKeypair } from "@flux402/sdk";

const kp = await generateAgentKeypair();
// 1. Fund a vault on Flux402 with kp.publicKeyHex (e.g., via POST /api/vaults or open_vault)

const client = new Flux402Client({
  vaultId: 1n,
  domainId: "464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031",
  privateKeyHex: kp.privateKeyHex,
  maxSpend: 250_000n, // Local safety ceiling (0.025 USDC)
});

// Automatically intercepts 402, increments cumulative voucher & nonce, signs, and retries:
const res = await client.fetch("http://localhost:4020/v1/metered/summarize", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "Summarize this payload..." }),
});
console.log(await res.json());
```

### Soroban Transaction Builder (`@flux402/sdk/soroban`)

```ts
import { buildBatchSettleTx, submitSignedTx } from "@flux402/sdk/soroban";

const { xdr } = await buildBatchSettleTx({
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  vaultContractId: "CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ",
  provider: providerPublicKey,
  vouchers: [latestSignedVoucher],
});
```

---

## Backend Gateway & Dynamic 402 Proxy (`@flux402/api`)

### Metered Endpoints

| Method & Path | Price (Stroops) | Description |
| :--- | :--- | :--- |
| `POST /v1/metered/summarize` | `5000` ($0.0005) | LLM-style text distillation & word count |
| `GET /v1/metered/oracle?pair=XLM/USDC` | `2000` ($0.0002) | Live FX & liquidity quote (`XLM/USDC`, `EURC/USDC`, `BTC/USDC`) |
| `POST /v1/metered/sentiment` | `3000` ($0.0003) | Financial sentiment & confidence scoring |
| `ALL /v1/proxy/:providerId` | Dynamic | Metered proxy forwarding paid calls to `provider.upstream_url` (or sandbox echo) |

### Management, Transaction & Telemetry REST API

| Endpoint | Description |
| :--- | :--- |
| `GET /api/health` | Service health, protocol version, and indexer status |
| `GET /api/stats` | Aggregated call counts, settled/pending volume, compression ratio, and indexer cursor |
| `GET /api/providers` | List all registered providers |
| `POST /api/providers` | Onboard a new metered API provider (`name`, `description`, `owner`, `payout`, `endpointBase`, `upstreamUrl`, `pricePerCall`) |
| `PATCH /api/providers/:id/status` | Pause or activate a provider (`{ active: boolean }`) |
| `GET /api/vaults` / `POST /api/vaults` | List vaults or register a new metered vault |
| `POST /api/vaults/:id/topup` | Top up an active vault balance |
| `POST /api/vaults/:id/close` | Request grace-period close (`Closing`) |
| `POST /api/tx/prepare-open-vault` | Build & simulate an unsigned Soroban `open_vault` XDR for Freighter signing |
| `POST /api/tx/submit` | Submit a Freighter-signed XDR transaction to Soroban RPC and poll finality |
| `GET /api/vouchers` | Recent accepted cumulative vouchers |
| `GET /api/settlements` / `POST /api/settlements/run` | List settlement batches or execute `BatchSettler.settleAllPending()` |
| `GET /api/events` | Indexed Soroban contract events (decoded from XDR `ScVal`) |

---

## Configuration & Environment Variables

Copy `.env.example` to `.env` to customize:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `4020` | HTTP port for `@flux402/api` |
| `DB_PATH` | `./flux402.db` | SQLite database file path (`:memory:` for tests) |
| `SOROBAN_RPC_URL` | `https://soroban-testnet.stellar.org` | Soroban JSON-RPC endpoint |
| `NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` | Stellar network passphrase |
| `REGISTRY_CONTRACT_ID` | `""` | Deployed `provider-registry` contract ID |
| `VAULT_CONTRACT_ID` | `""` | Deployed `meter-vault` contract ID (enables `soroban-rpc` mode) |
| `TOKEN_CONTRACT_ID` | `""` | Settlement token contract ID (e.g. USDC or Native XLM SAC) |
| `DOMAIN_ID` | `464c5558...30303031` | 32-byte hex domain separator matching `meter-vault` |
| `PROVIDER_SECRET_KEY` | `""` | Optional provider `S...` secret key for on-chain `batch_settle` submission |
| `FEE_BPS` | `100` | Protocol fee in basis points (`100` = 1.00%) |
| `GRACE_PERIOD_SECS` | `3600` | Grace period before `finalize_close` unlocks remaining funds |
| `INDEXER_POLL_MS` | `5000` | Soroban `getEvents` polling interval (ms) |
| `AUTO_SETTLE_INTERVAL_MS` | `0` | Periodic auto-settler interval in ms (`0` = manual trigger only) |
| `AUTO_SETTLE_THRESHOLD_STROOPS` | `50000` | Minimum pending stroops before auto-settler triggers |
| `RATE_LIMIT_MAX` | `120` | Sliding-window max requests per minute per IP (`0` = disabled) |

---

## Local Development & Testing

### Prerequisites
- **Rust** + `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI** (`stellar` v28+)
- **Node.js** `>= 22` (uses built-in `node:sqlite`) + **pnpm**

### 1. Test & Build Soroban Contracts

```bash
cargo test
stellar contract build
```

### 2. Install, Test & Build TypeScript Workspace

```bash
pnpm install
pnpm -r test
pnpm -r build
```

### 3. Run the Gateway & Web Dashboard

```bash
# Terminal 1: Start HTTP 402 Gateway, Indexer & Batch Settler (http://localhost:4020)
pnpm dev:api

# Terminal 2: Start React Dashboard & 402 AI Playground (http://localhost:5173)
pnpm dev:web
```

Open `http://localhost:5173` and explore:
- **Overview** — Real-time call volume, USDC settled, on-chain compression ratio, and registered providers.
- **Metered Vaults** — Generate agent Ed25519 keys, open vaults (with optional Freighter Testnet signing), top up, and request close.
- **Providers** — Register custom API endpoints behind `/v1/proxy/:providerId` and toggle active/paused status.
- **402 AI Playground** — Spin up an in-browser AI agent, burst metered requests, inspect the live `402 -> Ed25519 Sign -> 200 OK` trace, and batch-settle to the ledger.
- **Settlements & Events** — Inspect compressed settlement batches and decoded Soroban events.

### 4. Deploy Your Own Contracts to Stellar Testnet

```bash
STELLAR_SOURCE_ACCOUNT=alice ./scripts/deploy-testnet.sh
```

---

## Docker Compose (Production)

Run both `@flux402/api` (with persistent SQLite volume `flux402_data`) and `@flux402/web` (served via Nginx with `/api` and `/v1` reverse-proxied to `api:4020`):

```bash
docker compose up --build -d
```

- Dashboard & Reverse Proxy: `http://localhost:5173`
- Direct API Gateway: `http://localhost:4020`

---

## Security Model & Threat Mitigations

- **Hard Spend Caps (`max_spend`):** Even if an AI agent's signing key is compromised, it cannot authorize cumulative spend beyond the vault's on-chain `max_spend` or `deposited` balance.
- **Replay & Downgrade Protection:** `meter-vault` and the HTTP 402 gateway strictly enforce `voucher.nonce > vault.last_nonce` and `voucher.cumulative_amount > vault.settled`.
- **Domain Separation:** Every 80-byte payload embeds a 32-byte `domain_id`, preventing cross-network or cross-contract voucher replay.
- **Voucher Expiry:** Optional `expires_at` Unix timestamps invalidate stale off-chain authorizations.
- **Unilateral Safe Exit:** Consumers are never held hostage by an offline provider — `request_close` starts a deterministic grace period (`unlock_time`) after which `finalize_close` refunds all unsettled funds.
- **Gateway Rate Limiting:** Configurable sliding-window IP rate limiter protects metered endpoints from unauthenticated flood traffic.

---

## License

MIT
