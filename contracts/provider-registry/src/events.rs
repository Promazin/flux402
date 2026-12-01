use soroban_sdk::{contractevent, Address, Env, String};

#[contractevent(topics = ["reg", "new"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProviderRegistered {
    #[topic]
    pub provider_id: u64,
    pub owner: Address,
    pub payout: Address,
    pub price_per_unit: i128,
}

#[contractevent(topics = ["reg", "upd"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProviderUpdated {
    #[topic]
    pub provider_id: u64,
    pub payout: Address,
    pub metadata_uri: String,
    pub price_per_unit: i128,
}

#[contractevent(topics = ["reg", "status"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProviderStatusChanged {
    #[topic]
    pub provider_id: u64,
    pub active: bool,
}

pub fn emit_provider_registered(
    env: &Env,
    provider_id: u64,
    owner: &Address,
    payout: &Address,
    price_per_unit: i128,
) {
    ProviderRegistered {
        provider_id,
        owner: owner.clone(),
        payout: payout.clone(),
        price_per_unit,
    }
    .publish(env);
}

pub fn emit_provider_updated(
    env: &Env,
    provider_id: u64,
    payout: &Address,
    metadata_uri: &String,
    price_per_unit: i128,
) {
    ProviderUpdated {
        provider_id,
        payout: payout.clone(),
        metadata_uri: metadata_uri.clone(),
        price_per_unit,
    }
    .publish(env);
}

pub fn emit_provider_status(env: &Env, provider_id: u64, active: bool) {
    ProviderStatusChanged {
        provider_id,
        active,
    }
    .publish(env);
}
