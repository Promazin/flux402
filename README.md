# Flux402 — Sub-Cent Pay-Per-Call API & AI Agent Settlement Rail on Stellar/Soroban

**Flux402** solves the micro-payment bottleneck for APIs and autonomous AI agents. Traditional card rails ($0.30 + 2.9% minimums) make $0.0002–$0.005 per-call billing impossible, and AI agents cannot hold credit cards. Flux402 combines **HTTP 402 Payment Required**, **Ed25519 cumulative off-chain vouchers**, and **Soroban smart contracts** on Stellar so thousands of sub-cent API calls settle in a single ~5-second on-chain transaction.

---

## Architecture

```mermaid
flowchart LR
    Agent["AI Agent / SDK Client"] -->|"1. GET/POST /v1/metered/*"| GW["Flux402 HTTP 402 Gateway"]
    GW -->|"2. 402 + Price & Domain ID"| Agent
    Agent -->|"3. Sign 80-byte Ed25519 Voucher + Retry"| GW
    GW -->|"4. 200 OK + Receipt Headers"| Agent
    GW -->|"Store highest-nonce voucher"| DB[("SQLite Store")]
    Settler["Batch Settler"] -->|"5. batch_settle(vouchers)"| MV["Soroban: meter-vault"]
    MV -->|"6. Payout + Protocol Fee"| Provider["API Provider / Treasury"]
    Indexer["Soroban Event Indexer"] -->|"7. Poll getEvents"| MV
    Indexer --> DB
    Web["React + Tailwind Dashboard"] <-->|"REST /api/*"| GW
```

---

## Monorepo Layout

| Package / App | Purpose |
| :--- | :--- |
| [`contracts/provider-registry`](contracts/provider-registry) | Soroban contract for registering API providers, payout addresses, and per-call pricing |
| [`contracts/meter-vault`](contracts/meter-vault) | Soroban contract holding consumer USDC deposits, enforcing spend caps, verifying 80-byte Ed25519 vouchers, batch settlement, and grace-period refunds |
| [`packages/sdk`](packages/sdk) | `@flux402/sdk`: canonical 80-byte voucher codec, Ed25519 signer/verifier, HTTP 402 header helpers, and auto-paying `Flux402Client` |
| [`apps/api`](apps/api) | `@flux402/api`: Fastify HTTP 402 gateway, `node:sqlite` persistence, Soroban RPC event indexer, and batch settler |
| [`apps/web`](apps/web) | `@flux402/web`: React 19 + Vite + Tailwind dashboard with Overview, Metered Vaults, Settlements & Events, and interactive **402 AI Playground** |
| [`scripts/deploy-testnet.sh`](scripts/deploy-testnet.sh) | Builds release WASM artifacts and deploys & initializes both contracts on Stellar Testnet |

---

## Canonical 80-Byte Voucher Specification

Both Rust (`contracts/meter-vault/src/voucher.rs`) and TypeScript (`packages/sdk/src/voucher.ts`) encode the exact same 80-byte big-endian payload before Ed25519 signing/verification (`env.crypto().ed25519_verify` in Soroban):

| Byte Offset | Length | Field | Description |
| :--- | :--- | :--- | :--- |
| `0..8` | 8 | `magic` | ASCII `"FLUX402V"` |
| `8..40` | 32 | `domain_id` | Network + contract domain separator (`BytesN<32>`) |
| `40..48` | 8 | `vault_id` | `u64` big-endian |
| `48..64` | 16 | `cumulative_amount` | `i128` big-endian total cumulative stroops authorized |
| `64..72` | 8 | `nonce` | `u64` big-endian strictly monotonic nonce |
| `72..80` | 8 | `expires_at` | `u64` big-endian Unix timestamp (`0` = no expiry) |

### Security Guarantees
- **Spend Caps:** Consumers lock USDC in `meter-vault` with an explicit `max_spend` ceiling; agents can only sign up to the cap.
- **Replay Protection:** `nonce` must be strictly greater than `vault.last_nonce`, and `cumulative_amount` must strictly increase.
- **Domain Separation:** `domain_id` binds vouchers to a specific deployment and network.
- **Safe Unilateral Exit:** Consumers can call `request_close` to start a grace period (`unlock_time`), giving providers time to settle valid in-flight vouchers before `finalize_close` refunds the remainder.

---

## Quickstart (Local Development)

### Prerequisites
- Rust + `wasm32v1-none` target + Stellar CLI (`stellar`)
- Node.js `>= 22` (uses built-in `node:sqlite`) + `pnpm`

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

### 3. Run API Gateway + Web Dashboard
```bash
# Terminal 1 — HTTP 402 Gateway & Indexer (port 4020)
pnpm dev:api

# Terminal 2 — React Dashboard & 402 AI Playground (port 5173)
pnpm dev:web
```
Open `http://localhost:5173`, navigate to **402 AI Playground**, click **Provision Agent & Open Vault**, send metered calls, and click **Batch Settle Pending Calls to Ledger**.

---

## Stellar Testnet Deployment

```bash
# Ensure you have a funded Testnet identity (e.g. `stellar keys generate alice --network testnet --fund`)
STELLAR_SOURCE_ACCOUNT=alice ./scripts/deploy-testnet.sh
```
Set the printed `REGISTRY_CONTRACT_ID`, `VAULT_CONTRACT_ID`, and `DOMAIN_ID` in your `.env` to point `@flux402/api` and the Soroban event indexer at your live Testnet contracts.

---

## Live Stellar Testnet Deployment

The Soroban contracts are deployed and initialized on **Stellar Testnet**:

| Contract | Testnet Contract ID | Explorer |
| :--- | :--- | :--- |
| `provider-registry` | `CAHOKCSACB6ZN7UPZTSBWYBFCEWD3IZWV57FRJZN7JLR7PI5LYNHRFRO` | [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CAHOKCSACB6ZN7UPZTSBWYBFCEWD3IZWV57FRJZN7JLR7PI5LYNHRFRO) |
| `meter-vault` | `CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ` | [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CCLYZ327UG5BMLZA4MSIU27G7CBHRRQ4FQMTDGZ5JIXHOYOLAP2OO4GZ) |
| Token (Native XLM SAC) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | — |

Copy `.env.example` to `.env` to run `@flux402/api` against Testnet, and connect **Freighter** in the **Metered Vaults** tab to sign `open_vault` transactions on-chain.

---

## Dynamic HTTP 402 Proxy & Provider Onboarding

Register any custom API endpoint in the **Providers** tab (or `POST /api/providers`). Flux402 automatically exposes a pay-per-call metered proxy at:

```text
ALL /v1/proxy/:providerId
```

Requests without valid `X-Flux402-*` cumulative voucher headers receive `402 Payment Required` with the provider's price and `domain_id`; paid requests are forwarded to `upstream_url` (or echoed in sandbox mode).

---

## Docker Compose (Production)

```bash
docker compose up --build -d
```

- Web UI & Nginx reverse proxy: `http://localhost:5173`
- API Gateway & SQLite volume (`flux402_data`): `http://localhost:4020`
