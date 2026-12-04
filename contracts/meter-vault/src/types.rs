use soroban_sdk::{contracttype, Address, BytesN};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultStatus {
    Active = 0,
    Closing = 1,
    Closed = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
    pub treasury: Address,
    pub fee_bps: u32,
    pub grace_period_secs: u64,
    pub domain_id: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Vault {
    pub id: u64,
    pub consumer: Address,
    pub provider: Address,
    pub signer_pubkey: BytesN<32>,
    pub deposited: i128,
    pub settled: i128,
    pub max_spend: i128,
    pub last_nonce: u64,
    pub unlock_time: u64,
    pub status: VaultStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Voucher {
    pub vault_id: u64,
    pub cumulative_amount: i128,
    pub nonce: u64,
    pub expires_at: u64,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    NextVaultId,
    Vault(u64),
    Paused,
}
