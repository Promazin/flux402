use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidFeeBps = 3,
    InvalidAmount = 4,
    InvalidSpendCap = 5,
    VaultNotFound = 6,
    VaultNotActive = 7,
    VaultNotClosing = 8,
    VaultClosed = 9,
    Unauthorized = 10,
    VoucherExpired = 11,
    InvalidNonce = 12,
    InvalidCumulativeAmount = 13,
    InsufficientDeposit = 14,
    SpendCapExceeded = 15,
    GracePeriodNotElapsed = 16,
    ProviderMismatch = 17,
    ContractPaused = 18,
}
