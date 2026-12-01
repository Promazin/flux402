#!/usr/bin/env bash
set -euo pipefail

NETWORK="${STELLAR_NETWORK:-testnet}"
SOURCE_ACCOUNT="${STELLAR_SOURCE_ACCOUNT:-alice}"
TOKEN_ID="${USDC_TOKEN_ID:-}"
TREASURY="${FLUX402_TREASURY:-}"
FEE_BPS="${FLUX402_FEE_BPS:-100}"
GRACE_PERIOD_SECS="${FLUX402_GRACE_PERIOD_SECS:-3600}"
DOMAIN_ID="${FLUX402_DOMAIN_ID:-464c55583430325f5354454c4c41525f544553544e45545f56315f3030303031}"

echo "==> Funding $SOURCE_ACCOUNT on $NETWORK (if needed)..."
stellar keys fund "$SOURCE_ACCOUNT" --network "$NETWORK" >/dev/null 2>&1 || true

if [[ -z "$TOKEN_ID" ]]; then
  TOKEN_ID="$(stellar contract id asset --asset native --network "$NETWORK")"
fi

echo "==> Building Soroban WASM contracts..."
stellar contract build

ADMIN_ADDR="$(stellar keys address "$SOURCE_ACCOUNT")"
if [[ -z "$TREASURY" ]]; then
  TREASURY="$ADMIN_ADDR"
fi

echo "==> Deploying provider-registry to $NETWORK..."
REGISTRY_ID="$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/provider_registry.wasm \
  --source "$SOURCE_ACCOUNT" \
  --network "$NETWORK")"

echo "==> Initializing provider-registry ($REGISTRY_ID)..."
stellar contract invoke \
  --id "$REGISTRY_ID" \
  --source "$SOURCE_ACCOUNT" \
  --network "$NETWORK" \
  -- initialize --admin "$ADMIN_ADDR"

echo "==> Deploying meter-vault to $NETWORK..."
VAULT_ID="$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/meter_vault.wasm \
  --source "$SOURCE_ACCOUNT" \
  --network "$NETWORK")"

echo "==> Initializing meter-vault ($VAULT_ID)..."
stellar contract invoke \
  --id "$VAULT_ID" \
  --source "$SOURCE_ACCOUNT" \
  --network "$NETWORK" \
  -- initialize \
  --admin "$ADMIN_ADDR" \
  --token "$TOKEN_ID" \
  --treasury "$TREASURY" \
  --fee_bps "$FEE_BPS" \
  --grace_period_secs "$GRACE_PERIOD_SECS" \
  --domain_id "$DOMAIN_ID"

echo ""
echo "✅ Flux402 Testnet Deployment Complete!"
echo "REGISTRY_CONTRACT_ID=$REGISTRY_ID"
echo "VAULT_CONTRACT_ID=$VAULT_ID"
echo "TOKEN_CONTRACT_ID=$TOKEN_ID"
echo "DOMAIN_ID=$DOMAIN_ID"
