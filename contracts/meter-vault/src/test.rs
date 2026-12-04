#![cfg(test)]

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env, Vec,
};

fn create_token_contract<'a>(
    env: &Env,
    admin: &Address,
) -> (token::Client<'a>, token::StellarAssetClient<'a>, Address) {
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let addr = sac.address();
    (
        token::Client::new(env, &addr),
        token::StellarAssetClient::new(env, &addr),
        addr,
    )
}

fn domain_id(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0xAB; 32])
}

fn sign_voucher(
    env: &Env,
    signing_key: &SigningKey,
    domain: &BytesN<32>,
    vault_id: u64,
    cumulative_amount: i128,
    nonce: u64,
    expires_at: u64,
) -> Voucher {
    let payload = encode_voucher_payload(env, domain, vault_id, cumulative_amount, nonce, expires_at);
    let mut raw = [0u8; VOUCHER_PAYLOAD_LEN];
    payload.copy_into_slice(&mut raw);
    let sig = signing_key.sign(&raw);
    Voucher {
        vault_id,
        cumulative_amount,
        nonce,
        expires_at,
        signature: BytesN::from_array(env, &sig.to_bytes()),
    }
}

struct TestHarness<'a> {
    env: Env,
    client: MeterVaultContractClient<'a>,
    token: token::Client<'a>,
    consumer: Address,
    provider: Address,
    treasury: Address,
    signing_key: SigningKey,
    signer_pubkey: BytesN<32>,
    domain: BytesN<32>,
}

fn setup_harness() -> TestHarness<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let consumer = Address::generate(&env);
    let provider = Address::generate(&env);
    let treasury = Address::generate(&env);

    let (token, asset_admin, token_addr) = create_token_contract(&env, &token_admin);
    asset_admin.mint(&consumer, &10_000_000); // 1.0 USDC (7 decimals)

    let contract_id = env.register(MeterVaultContract, ());
    let client = MeterVaultContractClient::new(&env, &contract_id);
    let domain = domain_id(&env);

    // 1% fee (100 bps), 3600s grace period
    client.initialize(&admin, &token_addr, &treasury, &100, &3_600, &domain);

    let signing_key = SigningKey::from_bytes(&[0x11; 32]);
    let signer_pubkey = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

    TestHarness {
        env,
        client,
        token,
        consumer,
        provider,
        treasury,
        signing_key,
        signer_pubkey,
        domain,
    }
}

#[test]
fn test_deterministic_80_byte_voucher_payload_vector() {
    let env = Env::default();
    let domain = BytesN::from_array(&env, &[0xAB; 32]);
    let payload = encode_voucher_payload(&env, &domain, 1, 50_000, 3, 1_800_000_000);
    assert_eq!(payload.len(), 80);

    let mut raw = [0u8; 80];
    payload.copy_into_slice(&mut raw);
    assert_eq!(&raw[0..8], b"FLUX402V");
    assert_eq!(&raw[8..40], &[0xAB; 32]);
    assert_eq!(&raw[40..48], &1u64.to_be_bytes());
    assert_eq!(&raw[48..64], &50_000i128.to_be_bytes());
    assert_eq!(&raw[64..72], &3u64.to_be_bytes());
    assert_eq!(&raw[72..80], &1_800_000_000u64.to_be_bytes());
}

#[test]
fn test_full_vault_lifecycle_and_grace_period_close() {
    let h = setup_harness();
    let vault_id = h.client.open_vault(
        &h.consumer,
        &h.provider,
        &h.signer_pubkey,
        &1_000_000,
        &1_500_000,
    );
    assert_eq!(vault_id, 1);
    assert_eq!(h.client.vault_count(), 1);
    assert_eq!(h.client.remaining_balance(&vault_id), 1_000_000);

    // First voucher: cumulative 100_000 -> fee = 1_000, payout = 99_000
    let v1 = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 100_000, 1, 0);
    let delta1 = h.client.settle_voucher(&v1);
    assert_eq!(delta1, 100_000);
    assert_eq!(h.token.balance(&h.provider), 99_000);
    assert_eq!(h.token.balance(&h.treasury), 1_000);

    // Top up +500_000
    h.client.top_up(&vault_id, &500_000);
    assert_eq!(h.client.remaining_balance(&vault_id), 1_400_000);

    // Consumer requests close -> enters Closing with 3600s grace period
    let unlock = h.client.request_close(&vault_id);
    assert_eq!(unlock, 1_700_003_600);

    // Early finalize_close must fail
    assert!(h.client.try_finalize_close(&vault_id).is_err());

    // Provider can still settle a valid pre-authorized voucher during grace period
    let v2 = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 250_000, 2, 0);
    let delta2 = h.client.settle_voucher(&v2);
    assert_eq!(delta2, 150_000);

    // Advance ledger past grace period and finalize close
    h.env.ledger().with_mut(|l| l.timestamp = unlock);
    let refunded = h.client.finalize_close(&vault_id);
    assert_eq!(refunded, 1_250_000);
    assert_eq!(h.client.get_vault(&vault_id).status, VaultStatus::Closed);
}

#[test]
#[should_panic]
fn test_invalid_signature_panics() {
    let h = setup_harness();
    let vault_id = h
        .client
        .open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &500_000, &500_000);

    let wrong_key = SigningKey::from_bytes(&[0x22; 32]);
    let bad_voucher = sign_voucher(&h.env, &wrong_key, &h.domain, vault_id, 10_000, 1, 0);
    h.client.settle_voucher(&bad_voucher);
}

#[test]
fn test_replay_nonce_and_amount_and_cap_guards() {
    let h = setup_harness();
    let vault_id = h
        .client
        .open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &500_000, &500_000);

    let v1 = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 50_000, 5, 0);
    h.client.settle_voucher(&v1);

    // Same nonce rejected
    let replay = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 60_000, 5, 0);
    assert!(h.client.try_settle_voucher(&replay).is_err());

    // Lower cumulative amount rejected even with higher nonce
    let non_monotonic = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 40_000, 6, 0);
    assert!(h.client.try_settle_voucher(&non_monotonic).is_err());

    // Exceeding deposit/cap rejected
    let over_cap = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 600_000, 7, 0);
    assert!(h.client.try_settle_voucher(&over_cap).is_err());

    // Expired voucher rejected
    let expired = sign_voucher(
        &h.env,
        &h.signing_key,
        &h.domain,
        vault_id,
        80_000,
        8,
        1_699_999_999,
    );
    assert!(h.client.try_settle_voucher(&expired).is_err());
}

#[test]
fn test_batch_settle_and_provider_close() {
    let h = setup_harness();
    let v_id1 = h
        .client
        .open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &400_000, &400_000);
    let v_id2 = h
        .client
        .open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &400_000, &400_000);

    let mut batch = Vec::new(&h.env);
    batch.push_back(sign_voucher(&h.env, &h.signing_key, &h.domain, v_id1, 120_000, 1, 0));
    batch.push_back(sign_voucher(&h.env, &h.signing_key, &h.domain, v_id2, 80_000, 1, 0));

    let total = h.client.batch_settle(&h.provider, &batch);
    assert_eq!(total, 200_000);
    assert_eq!(h.token.balance(&h.provider), 198_000);
    assert_eq!(h.token.balance(&h.treasury), 2_000);

    // Cooperative provider_close refunds immediately without grace period
    let refund = h.client.provider_close(&v_id1);
    assert_eq!(refund, 280_000);
    assert_eq!(h.client.get_vault(&v_id1).status, VaultStatus::Closed);
}

#[test]
fn test_admin_update_config_and_pause_guard() {
    let h = setup_harness();
    let vault_id = h
        .client
        .open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &500_000, &500_000);

    // Update config: new treasury, 2.5% fee (250 bps), 7200s grace period
    let new_treasury = Address::generate(&h.env);
    h.client.update_config(&new_treasury, &250, &7_200);
    let cfg = h.client.get_config();
    assert_eq!(cfg.treasury, new_treasury);
    assert_eq!(cfg.fee_bps, 250);
    assert_eq!(cfg.grace_period_secs, 7_200);

    // Invalid fee_bps (> 1000) is rejected
    assert!(h.client.try_update_config(&new_treasury, &1_500, &7_200).is_err());

    // Pausing blocks open_vault and top_up, but allows settle_voucher and exits
    assert!(!h.client.is_paused());
    h.client.set_paused(&true);
    assert!(h.client.is_paused());

    assert!(h
        .client
        .try_open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &100_000, &100_000)
        .is_err());
    assert!(h.client.try_top_up(&vault_id, &50_000).is_err());

    // Settlement still works while paused (with updated 2.5% fee -> 2_500)
    let v1 = sign_voucher(&h.env, &h.signing_key, &h.domain, vault_id, 100_000, 1, 0);
    assert_eq!(h.client.settle_voucher(&v1), 100_000);
    assert_eq!(h.token.balance(&new_treasury), 2_500);

    // Grace-period exit still works while paused
    let unlock = h.client.request_close(&vault_id);
    h.env.ledger().with_mut(|l| l.timestamp = unlock);
    assert_eq!(h.client.finalize_close(&vault_id), 400_000);

    // Unpause restores open_vault
    h.client.set_paused(&false);
    let v2_id = h
        .client
        .open_vault(&h.consumer, &h.provider, &h.signer_pubkey, &100_000, &100_000);
    assert_eq!(v2_id, 2);
}
