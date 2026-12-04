use soroban_sdk::{contractevent, Address, Env};

#[contractevent(topics = ["vault", "open"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultOpened {
    #[topic]
    pub vault_id: u64,
    pub consumer: Address,
    pub provider: Address,
    pub deposit: i128,
    pub max_spend: i128,
}

#[contractevent(topics = ["vault", "topup"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultToppedUp {
    #[topic]
    pub vault_id: u64,
    pub amount: i128,
    pub new_deposited: i128,
}

#[contractevent(topics = ["vault", "settle"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VoucherSettled {
    #[topic]
    pub vault_id: u64,
    pub provider: Address,
    pub nonce: u64,
    pub delta: i128,
    pub fee: i128,
    pub cumulative_settled: i128,
}

#[contractevent(topics = ["vault", "closing"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CloseRequested {
    #[topic]
    pub vault_id: u64,
    pub unlock_time: u64,
}

#[contractevent(topics = ["vault", "closed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultClosed {
    #[topic]
    pub vault_id: u64,
    pub refunded: i128,
    pub total_settled: i128,
}

#[contractevent(topics = ["vault", "config"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConfigUpdated {
    pub treasury: Address,
    pub fee_bps: u32,
    pub grace_period_secs: u64,
}

#[contractevent(topics = ["vault", "paused"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PauseChanged {
    pub paused: bool,
}

pub fn emit_vault_opened(
    env: &Env,
    vault_id: u64,
    consumer: &Address,
    provider: &Address,
    deposit: i128,
    max_spend: i128,
) {
    VaultOpened {
        vault_id,
        consumer: consumer.clone(),
        provider: provider.clone(),
        deposit,
        max_spend,
    }
    .publish(env);
}

pub fn emit_vault_topped_up(env: &Env, vault_id: u64, amount: i128, new_deposited: i128) {
    VaultToppedUp {
        vault_id,
        amount,
        new_deposited,
    }
    .publish(env);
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
    VoucherSettled {
        vault_id,
        provider: provider.clone(),
        nonce,
        delta,
        fee,
        cumulative_settled,
    }
    .publish(env);
}

pub fn emit_close_requested(env: &Env, vault_id: u64, unlock_time: u64) {
    CloseRequested {
        vault_id,
        unlock_time,
    }
    .publish(env);
}

pub fn emit_vault_closed(env: &Env, vault_id: u64, refunded: i128, total_settled: i128) {
    VaultClosed {
        vault_id,
        refunded,
        total_settled,
    }
    .publish(env);
}

pub fn emit_config_updated(env: &Env, treasury: &Address, fee_bps: u32, grace_period_secs: u64) {
    ConfigUpdated {
        treasury: treasury.clone(),
        fee_bps,
        grace_period_secs,
    }
    .publish(env);
}

pub fn emit_pause_changed(env: &Env, paused: bool) {
    PauseChanged { paused }.publish(env);
}
