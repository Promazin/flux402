use soroban_sdk::{Bytes, BytesN, Env};

pub const VOUCHER_MAGIC: [u8; 8] = *b"FLUX402V";
pub const VOUCHER_PAYLOAD_LEN: usize = 80;

/// Encodes the canonical 80-byte voucher payload:
/// - [0..8]   magic "FLUX402V"
/// - [8..40]  domain_id (32 bytes)
/// - [40..48] vault_id (u64 big-endian)
/// - [48..64] cumulative_amount (i128 big-endian)
/// - [64..72] nonce (u64 big-endian)
/// - [72..80] expires_at (u64 big-endian; 0 = no expiry)
pub fn encode_voucher_payload(
    env: &Env,
    domain_id: &BytesN<32>,
    vault_id: u64,
    cumulative_amount: i128,
    nonce: u64,
    expires_at: u64,
) -> Bytes {
    let mut buf = [0u8; VOUCHER_PAYLOAD_LEN];
    buf[0..8].copy_from_slice(&VOUCHER_MAGIC);
    buf[8..40].copy_from_slice(&domain_id.to_array());
    buf[40..48].copy_from_slice(&vault_id.to_be_bytes());
    buf[48..64].copy_from_slice(&cumulative_amount.to_be_bytes());
    buf[64..72].copy_from_slice(&nonce.to_be_bytes());
    buf[72..80].copy_from_slice(&expires_at.to_be_bytes());
    Bytes::from_slice(env, &buf)
}

/// Verifies an Ed25519 signature over the canonical 80-byte voucher payload.
/// Panics inside Soroban host crypto if signature verification fails.
pub fn verify_voucher_signature(
    env: &Env,
    domain_id: &BytesN<32>,
    signer_pubkey: &BytesN<32>,
    vault_id: u64,
    cumulative_amount: i128,
    nonce: u64,
    expires_at: u64,
    signature: &BytesN<64>,
) {
    let payload = encode_voucher_payload(
        env,
        domain_id,
        vault_id,
        cumulative_amount,
        nonce,
        expires_at,
    );
    env.crypto()
        .ed25519_verify(signer_pubkey, &payload, signature);
}
