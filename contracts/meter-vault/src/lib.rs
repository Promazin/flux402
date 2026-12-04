#![no_std]

mod errors;
mod events;
mod types;
mod voucher;

#[cfg(test)]
mod test;

pub use errors::VaultError;
pub use types::{Config, DataKey, Vault, VaultStatus, Voucher};
pub use voucher::{encode_voucher_payload, VOUCHER_MAGIC, VOUCHER_PAYLOAD_LEN};

use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env, Vec};

const MAX_FEE_BPS: u32 = 1_000; // 10.00%
const BPS_DENOMINATOR: i128 = 10_000;
const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400;
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 518_400;
const PERSISTENT_BUMP_AMOUNT: u32 = 3_110_400;

#[contract]
pub struct MeterVaultContract;

#[contractimpl]
impl MeterVaultContract {
    /// Initializes the MeterVault contract with token, treasury, fee rate, grace period, and domain separator.
    pub fn initialize(
        env: Env,
        admin: Address,
        token: Address,
        treasury: Address,
        fee_bps: u32,
        grace_period_secs: u64,
        domain_id: BytesN<32>,
    ) -> Result<(), VaultError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(VaultError::AlreadyInitialized);
        }
        if fee_bps > MAX_FEE_BPS {
            return Err(VaultError::InvalidFeeBps);
        }
        admin.require_auth();

        let config = Config {
            admin,
            token,
            treasury,
            fee_bps,
            grace_period_secs,
            domain_id,
        };
        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::NextVaultId, &1u64);
        env.storage().instance().set(&DataKey::Paused, &false);
        extend_instance(&env);
        Ok(())
    }

    /// Updates treasury, fee_bps, and grace period. Callable only by contract admin.
    pub fn update_config(
        env: Env,
        treasury: Address,
        fee_bps: u32,
        grace_period_secs: u64,
    ) -> Result<(), VaultError> {
        let mut config = read_config(&env)?;
        config.admin.require_auth();
        if fee_bps > MAX_FEE_BPS {
            return Err(VaultError::InvalidFeeBps);
        }

        config.treasury = treasury.clone();
        config.fee_bps = fee_bps;
        config.grace_period_secs = grace_period_secs;
        env.storage().instance().set(&DataKey::Config, &config);
        extend_instance(&env);

        events::emit_config_updated(&env, &treasury, fee_bps, grace_period_secs);
        Ok(())
    }

    /// Pauses or unpauses new vault creation and top-ups. Settlement and exits remain enabled.
    pub fn set_paused(env: Env, paused: bool) -> Result<(), VaultError> {
        let config = read_config(&env)?;
        config.admin.require_auth();

        env.storage().instance().set(&DataKey::Paused, &paused);
        extend_instance(&env);

        events::emit_pause_changed(&env, paused);
        Ok(())
    }

    /// Returns whether new vault creation and top-ups are currently paused.
    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    /// Opens a metered USDC vault for a consumer -> provider relationship with an agent Ed25519 pubkey.
    pub fn open_vault(
        env: Env,
        consumer: Address,
        provider: Address,
        signer_pubkey: BytesN<32>,
        deposit: i128,
        max_spend: i128,
    ) -> Result<u64, VaultError> {
        let config = read_config(&env)?;
        if Self::is_paused(env.clone()) {
            return Err(VaultError::ContractPaused);
        }
        consumer.require_auth();

        if deposit <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        if max_spend < deposit {
            return Err(VaultError::InvalidSpendCap);
        }

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&consumer, &env.current_contract_address(), &deposit);

        let vault_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextVaultId)
            .unwrap_or(1u64);

        let vault = Vault {
            id: vault_id,
            consumer: consumer.clone(),
            provider: provider.clone(),
            signer_pubkey,
            deposited: deposit,
            settled: 0,
            max_spend,
            last_nonce: 0,
            unlock_time: 0,
            status: VaultStatus::Active,
        };

        let key = DataKey::Vault(vault_id);
        env.storage().persistent().set(&key, &vault);
        extend_persistent(&env, &key);

        env.storage()
            .instance()
            .set(&DataKey::NextVaultId, &(vault_id + 1));
        extend_instance(&env);

        events::emit_vault_opened(&env, vault_id, &consumer, &provider, deposit, max_spend);
        Ok(vault_id)
    }

    /// Adds additional funds to an active vault.
    pub fn top_up(env: Env, vault_id: u64, amount: i128) -> Result<(), VaultError> {
        let config = read_config(&env)?;
        if Self::is_paused(env.clone()) {
            return Err(VaultError::ContractPaused);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let key = DataKey::Vault(vault_id);
        let mut vault: Vault = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)?;

        if vault.status != VaultStatus::Active {
            return Err(VaultError::VaultNotActive);
        }
        vault.consumer.require_auth();

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&vault.consumer, &env.current_contract_address(), &amount);

        vault.deposited = vault
            .deposited
            .checked_add(amount)
            .ok_or(VaultError::InvalidAmount)?;

        env.storage().persistent().set(&key, &vault);
        extend_persistent(&env, &key);
        extend_instance(&env);

        events::emit_vault_topped_up(&env, vault_id, amount, vault.deposited);
        Ok(())
    }

    /// Updates the maximum spend cap for a vault (must be >= already settled amount).
    pub fn update_spend_cap(
        env: Env,
        vault_id: u64,
        new_max_spend: i128,
    ) -> Result<(), VaultError> {
        let _config = read_config(&env)?;
        let key = DataKey::Vault(vault_id);
        let mut vault: Vault = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)?;

        if vault.status == VaultStatus::Closed {
            return Err(VaultError::VaultClosed);
        }
        vault.consumer.require_auth();

        if new_max_spend < vault.settled {
            return Err(VaultError::InvalidSpendCap);
        }

        vault.max_spend = new_max_spend;
        env.storage().persistent().set(&key, &vault);
        extend_persistent(&env, &key);
        extend_instance(&env);
        Ok(())
    }

    /// Settles a single signed cumulative voucher for its provider.
    pub fn settle_voucher(env: Env, voucher: Voucher) -> Result<i128, VaultError> {
        let config = read_config(&env)?;
        let key = DataKey::Vault(voucher.vault_id);
        let vault: Vault = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)?;

        vault.provider.require_auth();
        settle_single_vault(&env, &config, vault, &voucher)
    }

    /// Batch-settles multiple signed cumulative vouchers belonging to `provider` in a single transaction.
    pub fn batch_settle(
        env: Env,
        provider: Address,
        vouchers: Vec<Voucher>,
    ) -> Result<i128, VaultError> {
        let config = read_config(&env)?;
        provider.require_auth();

        let mut total_delta: i128 = 0;
        for voucher in vouchers.iter() {
            let key = DataKey::Vault(voucher.vault_id);
            let vault: Vault = env
                .storage()
                .persistent()
                .get(&key)
                .ok_or(VaultError::VaultNotFound)?;

            if vault.provider != provider {
                return Err(VaultError::ProviderMismatch);
            }

            let delta = settle_single_vault(&env, &config, vault, &voucher)?;
            total_delta = total_delta
                .checked_add(delta)
                .ok_or(VaultError::InvalidAmount)?;
        }

        extend_instance(&env);
        Ok(total_delta)
    }

    /// Consumer initiates cooperative or unilateral vault close, starting the grace period.
    pub fn request_close(env: Env, vault_id: u64) -> Result<u64, VaultError> {
        let config = read_config(&env)?;
        let key = DataKey::Vault(vault_id);
        let mut vault: Vault = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)?;

        if vault.status != VaultStatus::Active {
            return Err(VaultError::VaultNotActive);
        }
        vault.consumer.require_auth();

        let unlock_time = env.ledger().timestamp() + config.grace_period_secs;
        vault.status = VaultStatus::Closing;
        vault.unlock_time = unlock_time;

        env.storage().persistent().set(&key, &vault);
        extend_persistent(&env, &key);
        extend_instance(&env);

        events::emit_close_requested(&env, vault_id, unlock_time);
        Ok(unlock_time)
    }

    /// Consumer finalizes vault close after the grace period has elapsed, refunding remaining balance.
    pub fn finalize_close(env: Env, vault_id: u64) -> Result<i128, VaultError> {
        let config = read_config(&env)?;
        let key = DataKey::Vault(vault_id);
        let mut vault: Vault = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)?;

        if vault.status != VaultStatus::Closing {
            return Err(VaultError::VaultNotClosing);
        }
        vault.consumer.require_auth();

        if env.ledger().timestamp() < vault.unlock_time {
            return Err(VaultError::GracePeriodNotElapsed);
        }

        let refund = vault.deposited - vault.settled;
        if refund > 0 {
            let token_client = token::Client::new(&env, &config.token);
            token_client.transfer(&env.current_contract_address(), &vault.consumer, &refund);
        }

        vault.status = VaultStatus::Closed;
        env.storage().persistent().set(&key, &vault);
        extend_persistent(&env, &key);
        extend_instance(&env);

        events::emit_vault_closed(&env, vault_id, refund, vault.settled);
        Ok(refund)
    }

    /// Provider immediately closes an active or closing vault and refunds any unsettled balance.
    pub fn provider_close(env: Env, vault_id: u64) -> Result<i128, VaultError> {
        let config = read_config(&env)?;
        let key = DataKey::Vault(vault_id);
        let mut vault: Vault = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)?;

        if vault.status == VaultStatus::Closed {
            return Err(VaultError::VaultClosed);
        }
        vault.provider.require_auth();

        let refund = vault.deposited - vault.settled;
        if refund > 0 {
            let token_client = token::Client::new(&env, &config.token);
            token_client.transfer(&env.current_contract_address(), &vault.consumer, &refund);
        }

        vault.status = VaultStatus::Closed;
        env.storage().persistent().set(&key, &vault);
        extend_persistent(&env, &key);
        extend_instance(&env);

        events::emit_vault_closed(&env, vault_id, refund, vault.settled);
        Ok(refund)
    }

    /// Returns full vault state.
    pub fn get_vault(env: Env, vault_id: u64) -> Result<Vault, VaultError> {
        let key = DataKey::Vault(vault_id);
        env.storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::VaultNotFound)
    }

    /// Returns global contract config.
    pub fn get_config(env: Env) -> Result<Config, VaultError> {
        read_config(&env)
    }

    /// Returns the domain separator bound to vouchers for this contract.
    pub fn get_domain_id(env: Env) -> Result<BytesN<32>, VaultError> {
        Ok(read_config(&env)?.domain_id)
    }

    /// Returns total vaults created.
    pub fn vault_count(env: Env) -> u64 {
        let next_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextVaultId)
            .unwrap_or(1);
        next_id.saturating_sub(1)
    }

    /// Returns remaining unsettled deposit balance for a vault.
    pub fn remaining_balance(env: Env, vault_id: u64) -> Result<i128, VaultError> {
        let vault = Self::get_vault(env, vault_id)?;
        Ok(vault.deposited - vault.settled)
    }
}

fn settle_single_vault(
    env: &Env,
    config: &Config,
    mut vault: Vault,
    voucher: &Voucher,
) -> Result<i128, VaultError> {
    if vault.status == VaultStatus::Closed {
        return Err(VaultError::VaultClosed);
    }

    if voucher.expires_at > 0 && env.ledger().timestamp() > voucher.expires_at {
        return Err(VaultError::VoucherExpired);
    }

    if voucher.nonce <= vault.last_nonce {
        return Err(VaultError::InvalidNonce);
    }

    if voucher.cumulative_amount <= vault.settled {
        return Err(VaultError::InvalidCumulativeAmount);
    }

    if voucher.cumulative_amount > vault.deposited {
        return Err(VaultError::InsufficientDeposit);
    }

    if voucher.cumulative_amount > vault.max_spend {
        return Err(VaultError::SpendCapExceeded);
    }

    voucher::verify_voucher_signature(
        env,
        &config.domain_id,
        &vault.signer_pubkey,
        voucher.vault_id,
        voucher.cumulative_amount,
        voucher.nonce,
        voucher.expires_at,
        &voucher.signature,
    );

    let delta = voucher.cumulative_amount - vault.settled;
    let fee = (delta * (config.fee_bps as i128)) / BPS_DENOMINATOR;
    let payout = delta - fee;

    let token_client = token::Client::new(env, &config.token);
    let contract_addr = env.current_contract_address();
    if payout > 0 {
        token_client.transfer(&contract_addr, &vault.provider, &payout);
    }
    if fee > 0 {
        token_client.transfer(&contract_addr, &config.treasury, &fee);
    }

    vault.settled = voucher.cumulative_amount;
    vault.last_nonce = voucher.nonce;

    let key = DataKey::Vault(vault.id);
    env.storage().persistent().set(&key, &vault);
    extend_persistent(env, &key);

    events::emit_voucher_settled(
        env,
        vault.id,
        &vault.provider,
        voucher.nonce,
        delta,
        fee,
        vault.settled,
    );

    Ok(delta)
}

fn read_config(env: &Env) -> Result<Config, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(VaultError::NotInitialized)
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_LIFETIME_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
}
