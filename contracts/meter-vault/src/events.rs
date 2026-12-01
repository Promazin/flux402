use soroban_sdk::{symbol_short, Address, Env};

pub fn emit_vault_opened(
    env: &Env,
    vault_id: u64,
    consumer: &Address,
    provider: &Address,
    deposit: i128,
    max_spend: i128,
) {
    env.events().publish(
        (symbol_short!("vault"), symbol_short!("open"), vault_id),
        (consumer.clone(), provider.clone(), deposit, max_spend),
    );
}

pub fn emit_vault_topped_up(env: &Env, vault_id: u64, amount: i128, new_deposited: i128) {
    env.events().publish(
        (symbol_short!("vault"), symbol_short!("topup"), vault_id),
        (amount, new_deposited),
    );
}

pub fn emit_voucher_settled(
    env: &Env,
    vault_id: u64,
    provider: &Address,
    nonce: u64,
    delta: i128,
    fee: i128,
    cumulative_settled: i128,
) {
    env.events().publish(
        (symbol_short!("vault"), symbol_short!("settle"), vault_id),
        (provider.clone(), nonce, delta, fee, cumulative_settled),
    );
}

pub fn emit_close_requested(env: &Env, vault_id: u64, unlock_time: u64) {
    env.events().publish(
        (symbol_short!("vault"), symbol_short!("closing"), vault_id),
        unlock_time,
    );
}

pub fn emit_vault_closed(env: &Env, vault_id: u64, refunded: i128, total_settled: i128) {
    env.events().publish(
        (symbol_short!("vault"), symbol_short!("closed"), vault_id),
        (refunded, total_settled),
    );
}
