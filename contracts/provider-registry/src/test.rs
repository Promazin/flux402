#![cfg(test)]

use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env, String};

fn setup(env: &Env) -> (ProviderRegistryContractClient<'_>, Address) {
    let contract_id = env.register(ProviderRegistryContract, ());
    let client = ProviderRegistryContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    client.initialize(&admin);
    (client, admin)
}

#[test]
fn test_register_and_update_provider() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin) = setup(&env);
    let owner = Address::generate(&env);
    let payout = Address::generate(&env);
    let uri = String::from_str(&env, "https://api.flux402.dev/providers/summarizer.json");

    let id = client.register_provider(&owner, &payout, &uri, &5_000);
    assert_eq!(id, 1);
    assert_eq!(client.provider_count(), 1);
    assert!(client.is_active(&1));

    let provider = client.get_provider(&1);
    assert_eq!(provider.owner, owner);
    assert_eq!(provider.payout, payout);
    assert_eq!(provider.price_per_unit, 5_000);
    assert!(provider.active);

    let new_payout = Address::generate(&env);
    let new_uri = String::from_str(&env, "https://api.flux402.dev/providers/summarizer-v2.json");
    client.update_provider(&1, &new_payout, &new_uri, &7_500);

    let updated = client.get_provider(&1);
    assert_eq!(updated.payout, new_payout);
    assert_eq!(updated.price_per_unit, 7_500);
}

#[test]
fn test_double_initialize_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin) = setup(&env);
    let res = client.try_initialize(&admin);
    assert!(res.is_err());
}

#[test]
fn test_invalid_price_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin) = setup(&env);
    let owner = Address::generate(&env);
    let payout = Address::generate(&env);
    let uri = String::from_str(&env, "https://example.com");

    let res = client.try_register_provider(&owner, &payout, &uri, &0);
    assert!(res.is_err());
}

#[test]
fn test_status_toggle_by_owner_and_admin_and_reject_stranger() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin) = setup(&env);
    let owner = Address::generate(&env);
    let payout = Address::generate(&env);
    let stranger = Address::generate(&env);
    let uri = String::from_str(&env, "https://example.com");

    let id = client.register_provider(&owner, &payout, &uri, &1_000);

    // Stranger cannot toggle
    assert!(client.try_set_provider_status(&stranger, &id, &false).is_err());

    // Admin can pause
    client.set_provider_status(&admin, &id, &false);
    assert!(!client.is_active(&id));

    // Owner can reactivate
    client.set_provider_status(&owner, &id, &true);
    assert!(client.is_active(&id));
}
