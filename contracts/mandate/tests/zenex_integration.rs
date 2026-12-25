use std::path::PathBuf;

use redline_mandate::{
    Lifecycle, Limits, MandateContract, MandateContractClient, MandateError, Mode, UnwindReason,
    Venue,
};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token, vec, Address, Bytes, BytesN, Env, IntoVal, Map, String as SorobanString, Symbol,
};

#[contract]
pub struct EchoVerifier;

#[contractimpl]
impl EchoVerifier {
    pub fn verify(_env: Env, signed_report: Bytes, _sender: Address) -> Bytes {
        signed_report.slice(0..288)
    }
}

#[contracttype]
#[derive(Clone, Debug)]
struct FactoryInitMeta {
    market_hash: BytesN<32>,
    treasury: Address,
    vault_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug)]
struct MarketConfig {
    adl_clear_target: i128,
    adl_max_pnl: i128,
    borrow_rate: i128,
    deposit_fee: i128,
    exec_fee: i128,
    fee_dom: i128,
    fee_non_dom: i128,
    funding_decrease: i128,
    funding_increase: i128,
    funding_max: i128,
    funding_min: i128,
    impact_scalar: i128,
    increased_borrow_rate: i128,
    init_margin: i128,
    keeper_rate: i128,
    liq_fee: i128,
    maintenance_margin: i128,
    max_open_interest: i128,
    max_pnl_trader: i128,
    max_pnl_withdraw: i128,
    max_position_notional: i128,
    max_util_open: i128,
    max_util_withdraw: i128,
    max_vault_balance: i128,
    min_deposit: i128,
    min_order_margin: i128,
    min_order_notional: i128,
    min_position_notional: i128,
    notional_lock: u64,
    redeem_fee: i128,
    redeem_lock: u64,
    target_util: i128,
    threshold_decrease_funding: i128,
    threshold_stable_funding: i128,
}

fn wasm_cache_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(".wasm-cache")
}

fn build_report(env: &Env, feed_id: &[u8; 32], ts: u32, price: i128, bid: i128, ask: i128) -> Bytes {
    let mut buf = [0u8; 352];
    buf[0..32].copy_from_slice(feed_id);
    // Word 1: validFrom, Word 2: observations, Word 5: expiresAt
    buf[32 + 28..64].copy_from_slice(&ts.to_be_bytes());
    buf[64 + 28..96].copy_from_slice(&ts.to_be_bytes());
    let exp = ts.saturating_add(30 * 24 * 3600);
    buf[160 + 28..192].copy_from_slice(&exp.to_be_bytes());
    // Words 6, 7, 8: price, bid, ask (big-endian i128 in lower 16 bytes of 32-byte word)
    buf[192 + 16..224].copy_from_slice(&price.to_be_bytes());
    buf[224 + 16..256].copy_from_slice(&bid.to_be_bytes());
    buf[256 + 16..288].copy_from_slice(&ask.to_be_bytes());
    Bytes::from_slice(env, &buf)
}

#[test]
fn mandate_open_reduce_and_unwind_against_release_zenex_wasms() {
    let cache = wasm_cache_dir();
    let oracle_path = cache.join("oracle_v1.0.0.wasm");
    let treasury_path = cache.join("treasury_v1.0.0.wasm");
    let market_path = cache.join("market_v1.0.0.wasm");
    let vault_path = cache.join("strategy-vault_v1.0.0.wasm");
    let factory_path = cache.join("factory_v1.0.0.wasm");
    let router_path = cache.join("market-router_v1.0.0.wasm");

    if !oracle_path.exists()
        || !treasury_path.exists()
        || !market_path.exists()
        || !vault_path.exists()
        || !factory_path.exists()
        || !router_path.exists()
    {
        assert!(
            std::env::var_os("CI").is_none(),
            "Missing Zenex release WASMs. Run scripts/fetch-zenex-wasm.sh"
        );
        return;
    }

    let oracle_wasm = std::fs::read(oracle_path).unwrap();
    let treasury_wasm = std::fs::read(treasury_path).unwrap();
    let market_wasm = std::fs::read(market_path).unwrap();
    let vault_wasm = std::fs::read(vault_path).unwrap();
    let factory_wasm = std::fs::read(factory_path).unwrap();
    let router_wasm = std::fs::read(router_path).unwrap();

    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let base_ts: u64 = 1_797_600_000;
    env.ledger().with_mut(|l| {
        l.sequence_number = 100;
        l.timestamp = base_ts;
    });

    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let stranger = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_id = sac.address();
    let token_admin = token::StellarAssetClient::new(&env, &token_id);
    let token_client = token::Client::new(&env, &token_id);

    let verifier_id = env.register(EchoVerifier, ());
    let oracle_id = env.register(
        oracle_wasm.as_slice(),
        (
            &admin,
            &verifier_id,
            15u64,
            60u64,
            500_000_000_000_000_000i128,
        ),
    );
    let treasury_id = env.register(treasury_wasm.as_slice(), (&admin, 300_000_000_000_000_000i128));

    let market_hash = env.deployer().upload_contract_wasm(market_wasm.as_slice());
    let vault_hash = env.deployer().upload_contract_wasm(vault_wasm.as_slice());

    let factory_id = env.register(
        factory_wasm.as_slice(),
        (
            &admin,
            FactoryInitMeta {
                market_hash,
                treasury: treasury_id,
                vault_hash,
            },
        ),
    );
    let router_id = env.register(router_wasm.as_slice(), ());

    let mut feed_bytes = [0u8; 32];
    feed_bytes[0] = 0x00;
    feed_bytes[1] = 0x03;
    feed_bytes[2] = 0x58;
    feed_bytes[3] = 0xcb;
    let feed_id = BytesN::from_array(&env, &feed_bytes);

    let cfg = MarketConfig {
        adl_clear_target: 400_000_000_000_000_000,
        adl_max_pnl: 550_000_000_000_000_000,
        borrow_rate: 15_854_895_992,
        deposit_fee: 1_000_000_000_000_000,
        exec_fee: 100_000,
        fee_dom: 600_000_000_000_000,
        fee_non_dom: 400_000_000_000_000,
        funding_decrease: 36_885,
        funding_increase: 885_267,
        funding_max: 6_373_921_868,
        funding_min: 317_097_920,
        impact_scalar: 100_000_000_000_000,
        increased_borrow_rate: 15_854_895_992,
        init_margin: 50_000_000_000_000_000,
        keeper_rate: 100_000_000_000_000_000,
        liq_fee: 5_000_000_000_000_000,
        maintenance_margin: 20_000_000_000_000_000,
        max_open_interest: 500_000_000_000,
        max_pnl_trader: 900_000_000_000_000_000,
        max_pnl_withdraw: 150_000_000_000_000_000,
        max_position_notional: 250_000_000_000,
        max_util_open: 800_000_000_000_000_000,
        max_util_withdraw: 900_000_000_000_000_000,
        max_vault_balance: 1_000_000_000_000,
        min_deposit: 10_000_000,
        min_order_margin: 10_000_000,
        min_order_notional: 10_000_000,
        min_position_notional: 10_000_000,
        notional_lock: 30,
        redeem_fee: 2_500_000_000_000_000,
        redeem_lock: 3600,
        target_util: 800_000_000_000_000_000,
        threshold_decrease_funding: 0,
        threshold_stable_funding: 40_000_000_000_000_000,
    };

    // Deploy market + vault via factory.deploy (use mock_all_auths only for Zenex setup,
    // then clear/use explicit mock_auths for Mandate operations).
    env.mock_all_auths();
    let salt = BytesN::from_array(&env, &[7u8; 32]);
    let (market_id, vault_id): (Address, Address) = env.invoke_contract(
        &factory_id,
        &Symbol::new(&env, "deploy"),
        vec![
            &env,
            admin.into_val(&env),
            salt.into_val(&env),
            token_id.into_val(&env),
            oracle_id.into_val(&env),
            feed_id.into_val(&env),
            cfg.into_val(&env),
            SorobanString::from_str(&env, "Test Vault").into_val(&env),
            SorobanString::from_str(&env, "tVLT").into_val(&env),
        ],
    );

    // Mint USDC to vault (LP liquidity) and owner.
    token_admin.mint(&vault_id, &50_000_000_000);
    token_admin.mint(&owner, &1_000_000_000);

    let limits = Limits {
        venues: vec![&env, Venue::Perp(market_id.clone())],
        max_order_notional: 200_000_000,
        max_position_notional: 250_000_000,
        max_leverage_bps: 50_000,
        expires_at_ledger: 50_000,
        heartbeat_ledgers: 12,
        unwind_bounty: 1_000_000,
    };

    let mandate_id = env.register(
        MandateContract,
        (&owner, &agent, &token_id, &router_id, &limits),
    );
    let mandate = MandateContractClient::new(&env, &mandate_id);
    mandate.deposit(&150_000_000);
    mandate.set_mode(&owner, &Mode::Normal);

    // Switch to explicit MockAuth (no mock_all_auths) for all Mandate calls so the
    // nested contract auth tree (Mandate -> Router -> Market -> Token) is really enforced.
    let open_price = build_report(
        &env,
        &feed_bytes,
        base_ts as u32,
        250_000_000_000_000_000,
        249_900_000_000_000_000,
        250_100_000_000_000_000,
    );

    let long_oid = mandate
        .mock_auths(&[MockAuth {
            address: &agent,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "open",
                args: (
                    &market_id,
                    true,
                    150_000_000i128,
                    40_000_000i128,
                    300_000_000_000_000_000i128,
                    &open_price,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .open(
            &market_id,
            &true,
            &150_000_000,
            &40_000_000,
            &300_000_000_000_000_000,
            &open_price,
        );
    assert!(long_oid > 0);

    // Second long push (150 + 150 = 300 > max_position_notional 250) reverts PositionTooLarge.
    let over_pos = mandate
        .mock_auths(&[MockAuth {
            address: &agent,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "open",
                args: (
                    &market_id,
                    true,
                    150_000_000i128,
                    40_000_000i128,
                    300_000_000_000_000_000i128,
                    &open_price,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_open(
            &market_id,
            &true,
            &150_000_000,
            &40_000_000,
            &300_000_000_000_000_000,
            &open_price,
        );
    assert_eq!(over_pos, Err(Ok(MandateError::PositionTooLarge)));

    // Also open a short so unwind exercises closing BOTH sides in a single tx.
    let short_oid = mandate
        .mock_auths(&[MockAuth {
            address: &agent,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "open",
                args: (
                    &market_id,
                    false,
                    100_000_000i128,
                    30_000_000i128,
                    200_000_000_000_000_000i128,
                    &open_price,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .open(
            &market_id,
            &false,
            &100_000_000,
            &30_000_000,
            &200_000_000_000_000_000,
            &open_price,
        );
    assert!(short_oid > long_oid);

    // Advance past notional_lock (30s) and heartbeat lapse (>12 ledgers).
    let close_ts = base_ts + 45;
    env.ledger().with_mut(|l| {
        l.sequence_number = 120;
        l.timestamp = close_ts;
    });
    assert_eq!(mandate.unwindable(), Some(UnwindReason::HeartbeatLapsed));

    let close_price = build_report(
        &env,
        &feed_bytes,
        close_ts as u32,
        250_000_000_000_000_000,
        249_900_000_000_000_000,
        250_100_000_000_000_000,
    );
    let mut prices = Map::new(&env);
    prices.set(market_id.clone(), close_price);

    let owner_before = token_client.balance(&owner);
    let to_owner = mandate
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "unwind",
                args: (&stranger, &prices).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .unwind(&stranger, &prices);

    assert_eq!(token_client.balance(&mandate_id), 0);
    assert_eq!(token_client.balance(&stranger), 1_000_000);
    assert_eq!(token_client.balance(&owner) - owner_before, to_owner);
    assert!(to_owner > 140_000_000);
    assert_eq!(mandate.state().lifecycle, Lifecycle::Unwound);
    assert_eq!(mandate.unwindable(), None);

    // Calling unwind again returns NotUnwindable.
    let res = mandate
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "unwind",
                args: (&stranger, &prices).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_unwind(&stranger, &prices);
    assert_eq!(res, Err(Ok(MandateError::NotUnwindable)));
}
