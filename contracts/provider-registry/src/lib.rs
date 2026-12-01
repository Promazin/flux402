#![no_std]

mod errors;
mod events;
mod types;

#[cfg(test)]
mod test;

pub use errors::RegistryError;
pub use types::{DataKey, Provider};

use soroban_sdk::{contract, contractimpl, Address, Env, String};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280; // ~1 day
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 518_400;
const PERSISTENT_BUMP_AMOUNT: u32 = 3_110_400; // ~180 days

#[contract]
pub struct ProviderRegistryContract;

#[contractimpl]
impl ProviderRegistryContract {
    /// Initializes the registry with a protocol admin address.
    pub fn initialize(env: Env, admin: Address) -> Result<(), RegistryError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(RegistryError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::NextId, &1u64);
        extend_instance(&env);
        Ok(())
    }

    /// Registers a new API/AI service provider and returns its sequential ID.
    pub fn register_provider(
        env: Env,
        owner: Address,
        payout: Address,
        metadata_uri: String,
        price_per_unit: i128,
    ) -> Result<u64, RegistryError> {
        ensure_initialized(&env)?;
        owner.require_auth();
        if price_per_unit <= 0 {
            return Err(RegistryError::InvalidPrice);
        }

        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1u64);
        let now = env.ledger().timestamp();

        let provider = Provider {
            id,
            owner: owner.clone(),
            payout: payout.clone(),
            metadata_uri,
            price_per_unit,
            active: true,
            created_at: now,
            updated_at: now,
        };

        let key = DataKey::Provider(id);
        env.storage().persistent().set(&key, &provider);
        extend_persistent(&env, &key);

        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        extend_instance(&env);

        events::emit_provider_registered(&env, id, &owner, &payout, price_per_unit);
        Ok(id)
    }

    /// Updates payout address, metadata URI, and unit price for an existing provider.
    pub fn update_provider(
        env: Env,
        provider_id: u64,
        payout: Address,
        metadata_uri: String,
        price_per_unit: i128,
    ) -> Result<(), RegistryError> {
        ensure_initialized(&env)?;
        if price_per_unit <= 0 {
            return Err(RegistryError::InvalidPrice);
        }

        let key = DataKey::Provider(provider_id);
        let mut provider: Provider = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(RegistryError::ProviderNotFound)?;

        provider.owner.require_auth();
        provider.payout = payout.clone();
        provider.metadata_uri = metadata_uri.clone();
        provider.price_per_unit = price_per_unit;
        provider.updated_at = env.ledger().timestamp();

        env.storage().persistent().set(&key, &provider);
        extend_persistent(&env, &key);
        extend_instance(&env);

        events::emit_provider_updated(&env, provider_id, &payout, &metadata_uri, price_per_unit);
        Ok(())
    }

    /// Pauses or activates a provider. Callable by the provider owner or registry admin.
    pub fn set_provider_status(
        env: Env,
        caller: Address,
        provider_id: u64,
        active: bool,
    ) -> Result<(), RegistryError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(RegistryError::NotInitialized)?;

        let key = DataKey::Provider(provider_id);
        let mut provider: Provider = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(RegistryError::ProviderNotFound)?;

        if caller != provider.owner && caller != admin {
            return Err(RegistryError::Unauthorized);
        }
        caller.require_auth();

        provider.active = active;
        provider.updated_at = env.ledger().timestamp();

        env.storage().persistent().set(&key, &provider);
        extend_persistent(&env, &key);
        extend_instance(&env);

        events::emit_provider_status(&env, provider_id, active);
        Ok(())
    }

    /// Returns full provider metadata.
    pub fn get_provider(env: Env, provider_id: u64) -> Result<Provider, RegistryError> {
        let key = DataKey::Provider(provider_id);
        env.storage()
            .persistent()
            .get(&key)
            .ok_or(RegistryError::ProviderNotFound)
    }

    /// Returns whether a provider exists and is active.
    pub fn is_active(env: Env, provider_id: u64) -> bool {
        let key = DataKey::Provider(provider_id);
        env.storage()
            .persistent()
            .get::<_, Provider>(&key)
            .map(|p| p.active)
            .unwrap_or(false)
    }

    /// Returns total registered provider count.
    pub fn provider_count(env: Env) -> u64 {
        let next_id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        next_id.saturating_sub(1)
    }
}

fn ensure_initialized(env: &Env) -> Result<(), RegistryError> {
    if !env.storage().instance().has(&DataKey::Admin) {
        return Err(RegistryError::NotInitialized);
    }
    Ok(())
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
