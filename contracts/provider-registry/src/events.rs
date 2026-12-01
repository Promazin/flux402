use soroban_sdk::{symbol_short, Address, Env, String};

pub fn emit_provider_registered(
    env: &Env,
    provider_id: u64,
    owner: &Address,
    payout: &Address,
    price_per_unit: i128,
) {
    env.events().publish(
        (symbol_short!("reg"), symbol_short!("new"), provider_id),
        (owner.clone(), payout.clone(), price_per_unit),
    );
}

pub fn emit_provider_updated(
    env: &Env,
    provider_id: u64,
    payout: &Address,
    metadata_uri: &String,
    price_per_unit: i128,
) {
    env.events().publish(
        (symbol_short!("reg"), symbol_short!("upd"), provider_id),
        (payout.clone(), metadata_uri.clone(), price_per_unit),
    );
}

pub fn emit_provider_status(env: &Env, provider_id: u64, active: bool) {
    env.events().publish(
        (symbol_short!("reg"), symbol_short!("status"), provider_id),
        active,
    );
}
