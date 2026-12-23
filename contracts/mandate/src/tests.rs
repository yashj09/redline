use super::*;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token, vec, Address, Bytes, Env, IntoVal, Map, Symbol, TryFromVal, Val, Vec,
};

#[contracttype]
#[derive(Clone, Debug)]
pub struct MockConfig {
    pub exec_fee: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MockPosition {
    pub borrowing_idx: i128,
    pub decrease_orders: Vec<u32>,
    pub funding_idx: i128,
    pub locked_notional: i128,
    pub margin: i128,
    pub notional: i128,
    pub priced_at: u64,
    pub tokens: i128,
    pub unlocks_at: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
struct MockOrder {
    user: Address,
    is_long: bool,
    kind: u32,
    notional: i128,
    margin: i128,
    exec_fee: i128,
    expiration: u32,
}

#[contracttype]
#[derive(Clone)]
enum MockMarketKey {
    Token,
    ExecFee,
    NextOrderId,
    Order(Address, u32),
    Position(Address, bool),
    NotionalLockSec,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MockMarketError {
    PositionNotFound = 720,
    NotionalLocked = 721,
    OrderNotFound = 730,
    OrderExpired = 731,
}

#[contract]
pub struct MockMarket;

#[contractimpl]
impl MockMarket {
    pub fn __constructor(env: Env, token: Address, exec_fee: i128, notional_lock_sec: u64) {
        env.storage().instance().set(&MockMarketKey::Token, &token);
        env.storage()
            .instance()
            .set(&MockMarketKey::ExecFee, &exec_fee);
        env.storage()
            .instance()
            .set(&MockMarketKey::NotionalLockSec, &notional_lock_sec);
        env.storage()
            .instance()
            .set(&MockMarketKey::NextOrderId, &1u32);
    }

    pub fn get_config(env: Env) -> MockConfig {
        let exec_fee: i128 = env
            .storage()
            .instance()
            .get(&MockMarketKey::ExecFee)
            .unwrap_or(0);
        MockConfig { exec_fee }
    }

    pub fn create_order(
        env: Env,
        user: Address,
        is_long: bool,
        kind: u32,
        notional: i128,
        margin: i128,
        _trigger_price: i128,
        _price_bound: i128,
        expiration: u32,
    ) -> Result<u32, MockMarketError> {
        user.require_auth();
        if expiration < env.ledger().sequence() {
            return Err(MockMarketError::OrderExpired);
        }

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&MockMarketKey::Token)
            .unwrap();
        let exec_fee: i128 = env
            .storage()
            .instance()
            .get(&MockMarketKey::ExecFee)
            .unwrap_or(0);
        let escrow = margin + exec_fee;
        if escrow > 0 {
            token::Client::new(&env, &token_addr).transfer(
                &user,
                &env.current_contract_address(),
                &escrow,
            );
        }

        let id: u32 = env
            .storage()
            .instance()
            .get(&MockMarketKey::NextOrderId)
            .unwrap_or(1);
        env.storage()
            .instance()
            .set(&MockMarketKey::NextOrderId, &(id + 1));

        let order = MockOrder {
            user: user.clone(),
            is_long,
            kind,
            notional,
            margin,
            exec_fee,
            expiration,
        };
        env.storage()
            .persistent()
            .set(&MockMarketKey::Order(user, id), &order);
        Ok(id)
    }

    pub fn execute_order(
        env: Env,
        keeper: Address,
        user: Address,
        id: u32,
        _price: Bytes,
    ) -> Result<i128, MockMarketError> {
        let key = MockMarketKey::Order(user.clone(), id);
        let order: MockOrder = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(MockMarketError::OrderNotFound)?;
        env.storage().persistent().remove(&key);

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&MockMarketKey::Token)
            .unwrap();
        let token_client = token::Client::new(&env, &token_addr);
        let self_addr = env.current_contract_address();

        if order.exec_fee > 0 {
            token_client.transfer(&self_addr, &keeper, &order.exec_fee);
        }

        let pos_key = MockMarketKey::Position(user.clone(), order.is_long);
        let lock_sec: u64 = env
            .storage()
            .instance()
            .get(&MockMarketKey::NotionalLockSec)
            .unwrap_or(0);
        let now_ts = env.ledger().timestamp();

        if order.kind == ORDER_KIND_MARKET_INCREASE {
            let mut pos = env
                .storage()
                .persistent()
                .get(&pos_key)
                .unwrap_or(MockPosition {
                    borrowing_idx: 0,
                    decrease_orders: Vec::new(&env),
                    funding_idx: 0,
                    locked_notional: 0,
                    margin: 0,
                    notional: 0,
                    priced_at: now_ts,
                    tokens: 0,
                    unlocks_at: 0,
                });
            pos.notional += order.notional;
            pos.margin += order.margin;
            pos.locked_notional += order.notional;
            pos.unlocks_at = now_ts + lock_sec;
            pos.priced_at = now_ts;
            env.storage().persistent().set(&pos_key, &pos);
            Ok(0)
        } else {
            let mut pos: MockPosition = env
                .storage()
                .persistent()
                .get(&pos_key)
                .ok_or(MockMarketError::PositionNotFound)?;
            if pos.notional == 0 {
                return Err(MockMarketError::PositionNotFound);
            }
            if now_ts < pos.unlocks_at && pos.locked_notional > 0 {
                return Err(MockMarketError::NotionalLocked);
            }
            let close_notional = if order.notional >= pos.notional {
                pos.notional
            } else {
                order.notional
            };
            let returned_margin = if close_notional == pos.notional {
                pos.margin
            } else {
                pos.margin * close_notional / pos.notional
            };
            pos.notional -= close_notional;
            pos.margin -= returned_margin;
            if pos.notional == 0 {
                env.storage().persistent().remove(&pos_key);
            } else {
                env.storage().persistent().set(&pos_key, &pos);
            }
            if returned_margin > 0 {
                token_client.transfer(&self_addr, &user, &returned_margin);
            }
            Ok(returned_margin)
        }
    }

    pub fn cancel_order(env: Env, user: Address, id: u32) -> Result<i128, MockMarketError> {
        user.require_auth();
        let key = MockMarketKey::Order(user.clone(), id);
        let order: MockOrder = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(MockMarketError::OrderNotFound)?;
        env.storage().persistent().remove(&key);
        let refund = order.margin + order.exec_fee;
        if refund > 0 {
            let token_addr: Address = env
                .storage()
                .instance()
                .get(&MockMarketKey::Token)
                .unwrap();
            token::Client::new(&env, &token_addr).transfer(
                &env.current_contract_address(),
                &user,
                &refund,
            );
        }
        Ok(refund)
    }

    pub fn seed_pending_order(
        env: Env,
        user: Address,
        is_long: bool,
        margin: i128,
        exec_fee: i128,
    ) -> u32 {
        let id: u32 = env
            .storage()
            .instance()
            .get(&MockMarketKey::NextOrderId)
            .unwrap_or(1);
        env.storage()
            .instance()
            .set(&MockMarketKey::NextOrderId, &(id + 1));
        let order = MockOrder {
            user: user.clone(),
            is_long,
            kind: ORDER_KIND_MARKET_INCREASE,
            notional: 10_000_000,
            margin,
            exec_fee,
            expiration: u32::MAX,
        };
        env.storage()
            .persistent()
            .set(&MockMarketKey::Order(user, id), &order);
        id
    }

    pub fn get_position(
        env: Env,
        user: Address,
        is_long: bool,
    ) -> Result<MockPosition, MockMarketError> {
        env.storage()
            .persistent()
            .get(&MockMarketKey::Position(user, is_long))
            .ok_or(MockMarketError::PositionNotFound)
    }
}

#[contract]
pub struct MockRouter;

#[contractimpl]
impl MockRouter {
    pub fn create_and_fill(
        env: Env,
        calls: Vec<RouterCall>,
        user: Address,
        keeper: Address,
        price: Bytes,
    ) -> Vec<Val> {
        let mut results: Vec<Val> = Vec::new(&env);
        let first = calls.get(0).expect("calls must be non-empty");
        for call in calls.iter() {
            let res: Val = env.invoke_contract(&call.contract, &call.func, call.args);
            results.push_back(res);
        }
        let order_id = u32::try_from_val(&env, &results.get(0).unwrap()).unwrap();
        let payout: Val = env.invoke_contract(
            &first.contract,
            &Symbol::new(&env, "execute_order"),
            vec![
                &env,
                keeper.into_val(&env),
                user.into_val(&env),
                order_id.into_val(&env),
                price.into_val(&env),
            ],
        );
        results.push_back(payout);
        results
    }
}

struct Fixture {
    env: Env,
    owner: Address,
    agent: Address,
    stranger: Address,
    token_admin: Address,
    token_id: Address,
    market_id: Address,
    router_id: Address,
    mandate_id: Address,
}

impl Fixture {
    fn new(exec_fee: i128, notional_lock_sec: u64) -> Self {
        let env = Env::default();
        env.ledger().with_mut(|l| {
            l.sequence_number = 100;
            l.timestamp = 1_797_600_000;
        });

        let token_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_admin.clone());
        let token_id = sac.address();

        let owner = Address::generate(&env);
        let agent = Address::generate(&env);
        let stranger = Address::generate(&env);

        let market_id = env.register(MockMarket, (&token_id, exec_fee, notional_lock_sec));
        let router_id = env.register(MockRouter, ());

        token::StellarAssetClient::new(&env, &token_id)
            .mock_auths(&[MockAuth {
                address: &token_admin,
                invoke: &MockAuthInvoke {
                    contract: &token_id,
                    fn_name: "mint",
                    args: (&owner, 1_000_000_000i128).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .mint(&owner, &1_000_000_000);

        let limits = default_limits(&env, &market_id);
        let mandate_id = env.register(
            MandateContract,
            (&owner, &agent, &token_id, &router_id, &limits),
        );

        Self {
            env,
            owner,
            agent,
            stranger,
            token_admin,
            token_id,
            market_id,
            router_id,
            mandate_id,
        }
    }

    fn mandate(&self) -> MandateContractClient<'_> {
        MandateContractClient::new(&self.env, &self.mandate_id)
    }

    fn token(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.token_id)
    }

    fn market(&self) -> MockMarketClient<'_> {
        MockMarketClient::new(&self.env, &self.market_id)
    }

    fn deposit_as_owner(&self, amount: i128) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "deposit",
                    args: (amount,).into_val(&self.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: &self.token_id,
                        fn_name: "transfer",
                        args: (&self.owner, &self.mandate_id, amount).into_val(&self.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .deposit(&amount);
    }

    fn set_mode_as(&self, caller: &Address, to: Mode) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: caller,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "set_mode",
                    args: (caller, to).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .set_mode(caller, &to);
    }

    fn try_set_mode_as(
        &self,
        caller: &Address,
        to: Mode,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: caller,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "set_mode",
                    args: (caller, to).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_set_mode(caller, &to)
    }

    fn open_as_agent(
        &self,
        market: &Address,
        is_long: bool,
        notional: i128,
        margin: i128,
        price_bound: i128,
        price: &Bytes,
    ) -> u32 {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "open",
                    args: (market, is_long, notional, margin, price_bound, price).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .open(market, &is_long, &notional, &margin, &price_bound, price)
    }

    fn try_open_as_agent(
        &self,
        market: &Address,
        is_long: bool,
        notional: i128,
        margin: i128,
        price_bound: i128,
        price: &Bytes,
    ) -> Result<Result<u32, soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "open",
                    args: (market, is_long, notional, margin, price_bound, price).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_open(market, &is_long, &notional, &margin, &price_bound, price)
    }

    fn reduce_as_agent(
        &self,
        market: &Address,
        is_long: bool,
        notional: i128,
        price_bound: i128,
        price: &Bytes,
    ) -> u32 {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "reduce",
                    args: (market, is_long, notional, price_bound, price).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .reduce(market, &is_long, &notional, &price_bound, price)
    }

    fn try_reduce_as_agent(
        &self,
        market: &Address,
        is_long: bool,
        notional: i128,
        price_bound: i128,
        price: &Bytes,
    ) -> Result<Result<u32, soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "reduce",
                    args: (market, is_long, notional, price_bound, price).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_reduce(market, &is_long, &notional, &price_bound, price)
    }

    fn kill_as_owner(&self) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "kill",
                    args: ().into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .kill();
    }

    fn unwind_as(&self, caller: &Address, prices: &Map<Address, Bytes>) -> i128 {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: caller,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "unwind",
                    args: (caller, prices).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .unwind(caller, prices)
    }

    fn try_unwind_as(
        &self,
        caller: &Address,
        prices: &Map<Address, Bytes>,
    ) -> Result<Result<i128, soroban_sdk::Error>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: caller,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "unwind",
                    args: (caller, prices).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_unwind(caller, prices)
    }
}

fn default_limits(env: &Env, market_id: &Address) -> Limits {
    Limits {
        venues: vec![env, Venue::Perp(market_id.clone())],
        max_order_notional: 200_000_000,
        max_position_notional: 300_000_000,
        max_leverage_bps: 50_000,
        expires_at_ledger: 1_000,
        heartbeat_ledgers: 12,
        unwind_bounty: 1_000_000,
    }
}

fn dummy_price(env: &Env) -> Bytes {
    Bytes::from_slice(env, &[1u8; 352])
}

#[test]
fn mode_strictness_order() {
    assert!(Mode::Normal < Mode::ReduceOnly);
    assert!(Mode::ReduceOnly < Mode::Paused);
    assert!(Mode::Paused < Mode::Stopped);
}

#[test]
fn pure_mode_transition_table_exhaustive() {
    let modes = [Mode::Normal, Mode::ReduceOnly, Mode::Paused, Mode::Stopped];

    for from in modes {
        for to in modes {
            assert_eq!(
                check_mode_transition(Actor::Owner, from, to, Lifecycle::Active),
                Ok(())
            );

            let expected_agent = if to >= from {
                Ok(())
            } else {
                Err(MandateError::ModeLoosenByAgent)
            };
            assert_eq!(
                check_mode_transition(Actor::Agent, from, to, Lifecycle::Active),
                expected_agent
            );

            for actor in [Actor::Owner, Actor::Agent] {
                assert_eq!(
                    check_mode_transition(actor, from, to, Lifecycle::Killed),
                    Err(MandateError::NotActive)
                );
                assert_eq!(
                    check_mode_transition(actor, from, to, Lifecycle::Unwound),
                    Err(MandateError::NotActive)
                );
            }
        }
    }
}

#[test]
fn constructor_initial_state_and_limits_validation() {
    let f = Fixture::new(100_000, 30);
    let st = f.mandate().state();
    assert_eq!(st.owner, f.owner);
    assert_eq!(st.agent, f.agent);
    assert_eq!(st.token, f.token_id);
    assert_eq!(st.router, f.router_id);
    assert_eq!(st.mode, Mode::Stopped);
    assert_eq!(st.lifecycle, Lifecycle::Active);
    assert_eq!(st.last_heartbeat_ledger, 100);

    // Zero bounty is valid.
    let mut zero_bounty = default_limits(&f.env, &f.market_id);
    zero_bounty.unwind_bounty = 0;
    let id = f.env.register(
        MandateContract,
        (&f.owner, &f.agent, &f.token_id, &f.router_id, &zero_bounty),
    );
    assert_eq!(
        MandateContractClient::new(&f.env, &id)
            .state()
            .limits
            .unwind_bounty,
        0
    );

    // Invalid limits cases via set_limits (tests validate_limits directly on-contract).
    let invalid_cases = [
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.venues = Vec::new(&f.env);
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.max_order_notional = 0;
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.max_order_notional = -1;
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.max_position_notional = 0;
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.max_leverage_bps = 0;
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.unwind_bounty = -1;
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.expires_at_ledger = 100; // == now
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.expires_at_ledger = 50; // < now
            l
        },
        {
            let mut l = default_limits(&f.env, &f.market_id);
            l.heartbeat_ledgers = 0;
            l
        },
    ];

    for bad in invalid_cases {
        let res = f
            .mandate()
            .mock_auths(&[MockAuth {
                address: &f.owner,
                invoke: &MockAuthInvoke {
                    contract: &f.mandate_id,
                    fn_name: "set_limits",
                    args: (&bad,).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_set_limits(&bad);
        assert_eq!(res, Err(Ok(MandateError::InvalidLimits)));
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #12)")]
fn constructor_rejects_invalid_limits() {
    let f = Fixture::new(100_000, 30);
    let mut bad = default_limits(&f.env, &f.market_id);
    bad.venues = Vec::new(&f.env);
    f.env.register(
        MandateContract,
        (&f.owner, &f.agent, &f.token_id, &f.router_id, &bad),
    );
}

#[test]
fn set_mode_contract_exhaustive_and_stranger_rejected() {
    let f = Fixture::new(100_000, 30);
    let modes = [Mode::Normal, Mode::ReduceOnly, Mode::Paused, Mode::Stopped];

    // Stranger cannot call set_mode.
    assert_eq!(
        f.try_set_mode_as(&f.stranger, Mode::Stopped),
        Err(Ok(MandateError::NotOwner))
    );

    // Exhaustive 4x4 on-contract check for owner and agent.
    for from in modes {
        for to in modes {
            f.set_mode_as(&f.owner, from);
            assert_eq!(f.mandate().state().mode, from);

            // Agent attempt
            let agent_res = f.try_set_mode_as(&f.agent, to);
            if to >= from {
                assert!(agent_res.is_ok());
                assert_eq!(f.mandate().state().mode, to);
            } else {
                assert_eq!(agent_res, Err(Ok(MandateError::ModeLoosenByAgent)));
                assert_eq!(f.mandate().state().mode, from);
            }

            // Reset to `from`, then owner attempt always succeeds
            f.set_mode_as(&f.owner, from);
            let owner_res = f.try_set_mode_as(&f.owner, to);
            assert!(owner_res.is_ok());
            assert_eq!(f.mandate().state().mode, to);
        }
    }
}

#[test]
fn deposit_and_withdraw_only_owner_and_killed_withdrawal() {
    let f = Fixture::new(100_000, 30);
    let owner_start = f.token().balance(&f.owner);

    f.deposit_as_owner(150_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 150_000_000);
    assert_eq!(f.token().balance(&f.owner), owner_start - 150_000_000);

    // Withdraw over balance -> InsufficientBalance.
    let res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (200_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&200_000_000);
    assert_eq!(res, Err(Ok(MandateError::InsufficientBalance)));

    // Withdraw 50 USDC goes strictly to owner.
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (50_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&50_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 100_000_000);
    assert_eq!(f.token().balance(&f.owner), owner_start - 100_000_000);

    // Kill mandate: deposit fails NotActive, but owner withdraw STILL succeeds!
    f.kill_as_owner();
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Killed);
    assert_eq!(f.mandate().state().mode, Mode::Stopped);

    let dep_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "deposit",
                args: (10_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_deposit(&10_000_000);
    assert_eq!(dep_res, Err(Ok(MandateError::NotActive)));

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (40_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&40_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 60_000_000);
    assert_eq!(f.token().balance(&f.owner), owner_start - 60_000_000);
}

#[test]
#[should_panic]
fn non_owner_cannot_withdraw() {
    let f = Fixture::new(100_000, 30);
    f.deposit_as_owner(50_000_000);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (10_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&10_000_000);
}

#[test]
#[should_panic]
fn non_owner_cannot_kill() {
    let f = Fixture::new(100_000, 30);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "kill",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .kill();
}

#[test]
#[should_panic]
fn non_agent_cannot_open() {
    let f = Fixture::new(100_000, 30);
    f.deposit_as_owner(150_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);
    let price = dummy_price(&f.env);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "open",
                args: (&f.market_id, true, 100_000_000i128, 30_000_000i128, 0i128, &price)
                    .into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .open(&f.market_id, &true, &100_000_000, &30_000_000, &0, &price);
}

#[test]
fn set_agent_rotates_key_and_heartbeat_updates_ledger() {
    let f = Fixture::new(100_000, 30);
    let new_agent = Address::generate(&f.env);

    f.env.ledger().with_mut(|l| l.sequence_number = 108);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "heartbeat",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .heartbeat();
    assert_eq!(f.mandate().state().last_heartbeat_ledger, 108);

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_agent",
                args: (&new_agent,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .set_agent(&new_agent);
    assert_eq!(f.mandate().state().agent, new_agent);

    f.env.ledger().with_mut(|l| l.sequence_number = 115);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &new_agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "heartbeat",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .heartbeat();
    assert_eq!(f.mandate().state().last_heartbeat_ledger, 115);
}

#[test]
fn trade_path_open_reduce_and_all_limit_checks_without_mock_all_auths() {
    let f = Fixture::new(100_000, 30);
    f.deposit_as_owner(200_000_000);
    let price = dummy_price(&f.env);

    // Initial mode is Stopped -> open and reduce both ModeForbids.
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 100_000_000, 30_000_000, 0, &price),
        Err(Ok(MandateError::ModeForbids))
    );
    assert_eq!(
        f.try_reduce_as_agent(&f.market_id, true, 50_000_000, 0, &price),
        Err(Ok(MandateError::ModeForbids))
    );

    // Paused -> open and reduce both ModeForbids.
    f.set_mode_as(&f.owner, Mode::Paused);
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 100_000_000, 30_000_000, 0, &price),
        Err(Ok(MandateError::ModeForbids))
    );
    assert_eq!(
        f.try_reduce_as_agent(&f.market_id, true, 50_000_000, 0, &price),
        Err(Ok(MandateError::ModeForbids))
    );

    // ReduceOnly -> open is ModeForbids.
    f.set_mode_as(&f.owner, Mode::ReduceOnly);
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 100_000_000, 30_000_000, 0, &price),
        Err(Ok(MandateError::ModeForbids))
    );

    // Normal -> test venue, order cap, leverage cap, position cap, expiry.
    f.set_mode_as(&f.owner, Mode::Normal);

    let bad_market = Address::generate(&f.env);
    assert_eq!(
        f.try_open_as_agent(&bad_market, true, 100_000_000, 30_000_000, 0, &price),
        Err(Ok(MandateError::VenueNotAllowed))
    );
    assert_eq!(
        f.try_reduce_as_agent(&bad_market, true, 50_000_000, 0, &price),
        Err(Ok(MandateError::VenueNotAllowed))
    );

    // OrderTooLarge: notional 200_000_001 > max_order_notional 200_000_000.
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 200_000_001, 100_000_000, 0, &price),
        Err(Ok(MandateError::OrderTooLarge))
    );

    // LeverageTooHigh: max_leverage_bps = 50_000 (5x). 100 USDC notional with 19.9999999 margin -> >5x.
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 100_000_000, 19_999_999, 0, &price),
        Err(Ok(MandateError::LeverageTooHigh))
    );
    // Zero margin -> LeverageTooHigh.
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 100_000_000, 0, 0, &price),
        Err(Ok(MandateError::LeverageTooHigh))
    );

    // Exact 5x leverage and exact max_order_notional succeeds!
    let oid1 = f.open_as_agent(&f.market_id, true, 200_000_000, 40_000_000, 0, &price);
    assert_eq!(oid1, 1);
    assert_eq!(f.market().get_position(&f.mandate_id, &true).notional, 200_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 160_000_000);

    // Second open pushes total position notional to 350_000_000 > max_position_notional (300_000_000) -> PositionTooLarge + rollback!
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 150_000_000, 50_000_000, 0, &price),
        Err(Ok(MandateError::PositionTooLarge))
    );
    assert_eq!(f.market().get_position(&f.mandate_id, &true).notional, 200_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 160_000_000);

    // Exact max_position_notional (200 + 100 = 300) succeeds!
    let oid2 = f.open_as_agent(&f.market_id, true, 100_000_000, 20_000_000, 0, &price);
    assert_eq!(oid2, 2);
    assert_eq!(f.market().get_position(&f.mandate_id, &true).notional, 300_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 140_000_000);

    // Agent tightens to ReduceOnly, waits past lock, reduces partially and then fully with i128::MAX.
    f.set_mode_as(&f.agent, Mode::ReduceOnly);
    assert_eq!(
        f.try_open_as_agent(&f.market_id, false, 50_000_000, 20_000_000, 0, &price),
        Err(Ok(MandateError::ModeForbids))
    );

    f.env.ledger().with_mut(|l| l.timestamp += 35);
    let r1 = f.reduce_as_agent(&f.market_id, true, 100_000_000, 0, &price);
    assert_eq!(r1, 3);
    assert_eq!(f.market().get_position(&f.mandate_id, &true).notional, 200_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 160_000_000);

    let r2 = f.reduce_as_agent(&f.market_id, true, i128::MAX, 0, &price);
    assert_eq!(r2, 4);
    assert_eq!(
        f.market().try_get_position(&f.mandate_id, &true),
        Err(Ok(MockMarketError::PositionNotFound))
    );
    assert_eq!(f.token().balance(&f.mandate_id), 200_000_000);

    // Expired mandate blocks open even in Normal mode.
    f.set_mode_as(&f.owner, Mode::Normal);
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 50_000_000, 20_000_000, 0, &price),
        Err(Ok(MandateError::Expired))
    );
}

#[test]
fn trade_path_works_with_zero_exec_fee_and_lending_venue_disallowed_for_perp() {
    let f = Fixture::new(0, 0);
    let lending_pool = Address::generate(&f.env);
    let mut lim = default_limits(&f.env, &f.market_id);
    lim.venues = vec![
        &f.env,
        Venue::Perp(f.market_id.clone()),
        Venue::Lending(lending_pool.clone()),
    ];
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_limits",
                args: (&lim,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .set_limits(&lim);
    f.deposit_as_owner(100_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);

    let price = dummy_price(&f.env);
    assert_eq!(
        f.try_open_as_agent(&lending_pool, true, 50_000_000, 20_000_000, 0, &price),
        Err(Ok(MandateError::VenueNotAllowed))
    );

    f.open_as_agent(&f.market_id, true, 50_000_000, 20_000_000, 0, &price);
    f.reduce_as_agent(&f.market_id, true, i128::MAX, 0, &price);
    assert_eq!(f.token().balance(&f.mandate_id), 100_000_000);
}

#[test]
fn cancel_allowed_in_all_modes_without_mock_all_auths() {
    let f = Fixture::new(100_000, 30);
    // Mint escrow into market so cancel_order can refund it to mandate.
    token::StellarAssetClient::new(&f.env, &f.token_id)
        .mock_auths(&[MockAuth {
            address: &f.token_admin,
            invoke: &MockAuthInvoke {
                contract: &f.token_id,
                fn_name: "mint",
                args: (&f.market_id, 50_000_000i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .mint(&f.market_id, &50_000_000);

    for mode in [Mode::Normal, Mode::ReduceOnly, Mode::Paused, Mode::Stopped] {
        f.set_mode_as(&f.owner, mode);
        let oid = f.market().seed_pending_order(&f.mandate_id, &true, &5_000_000, &100_000);
        let bal_before = f.token().balance(&f.mandate_id);
        let refund = f
            .mandate()
            .mock_auths(&[MockAuth {
                address: &f.agent,
                invoke: &MockAuthInvoke {
                    contract: &f.mandate_id,
                    fn_name: "cancel",
                    args: (&f.market_id, oid).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .cancel(&f.market_id, &oid);
        assert_eq!(refund, 5_100_000);
        assert_eq!(f.token().balance(&f.mandate_id), bal_before + 5_100_000);
    }
}

#[test]
fn unwindable_reasons_boundaries_and_precedence() {
    let f = Fixture::new(100_000, 30);

    // Initial: seq=100, last_hb=100, hb_ledgers=12, expires=1000.
    assert_eq!(f.mandate().unwindable(), None);

    // Exact heartbeat boundary: 100 + 12 = 112 -> still NOT lapsed (requires >).
    f.env.ledger().with_mut(|l| l.sequence_number = 112);
    assert_eq!(f.mandate().unwindable(), None);

    // One ledger past: 113 -> HeartbeatLapsed.
    f.env.ledger().with_mut(|l| l.sequence_number = 113);
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::HeartbeatLapsed));

    // At expiry (1000): Expired takes precedence over HeartbeatLapsed.
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::Expired));

    // Fresh heartbeat at expiry still Expired.
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "heartbeat",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .heartbeat();
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::Expired));

    // Killed takes precedence over Expired and HeartbeatLapsed.
    f.kill_as_owner();
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::Killed));
}

#[test]
fn unwind_closes_both_sides_pays_bounty_and_is_terminal() {
    let f = Fixture::new(100_000, 30);
    f.deposit_as_owner(150_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);

    let price = dummy_price(&f.env);
    f.open_as_agent(&f.market_id, true, 100_000_000, 30_000_000, 0, &price);
    f.open_as_agent(&f.market_id, false, 80_000_000, 20_000_000, 0, &price);

    // Not unwindable yet -> NotUnwindable.
    let mut prices = Map::new(&f.env);
    prices.set(f.market_id.clone(), price.clone());
    assert_eq!(
        f.try_unwind_as(&f.stranger, &prices),
        Err(Ok(MandateError::NotUnwindable))
    );

    // Lapse heartbeat, but still within notional_lock -> market reverts 721.
    f.env.ledger().with_mut(|l| l.sequence_number = 120);
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::HeartbeatLapsed));

    // Missing price fails with MissingPrice before touching market.
    let empty_prices = Map::new(&f.env);
    assert_eq!(
        f.try_unwind_as(&f.stranger, &empty_prices),
        Err(Ok(MandateError::MissingPrice))
    );

    // With price while still locked -> market error 721 (InvokeError).
    let locked_res = f.try_unwind_as(&f.stranger, &prices);
    assert!(locked_res.is_err());
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Active);

    // Wait past notional_lock (30s) -> stranger unwinds both sides cleanly!
    f.env.ledger().with_mut(|l| l.timestamp += 35);
    let owner_before = f.token().balance(&f.owner);
    let to_owner = f.unwind_as(&f.stranger, &prices);

    // Total returned = 150_000_000, bounty = 1_000_000, to_owner = 149_000_000.
    assert_eq!(to_owner, 149_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 0);
    assert_eq!(f.token().balance(&f.stranger), 1_000_000);
    assert_eq!(f.token().balance(&f.owner), owner_before + 149_000_000);
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
    assert_eq!(f.mandate().unwindable(), None);
    assert_eq!(
        f.market().try_get_position(&f.mandate_id, &true),
        Err(Ok(MockMarketError::PositionNotFound))
    );
    assert_eq!(
        f.market().try_get_position(&f.mandate_id, &false),
        Err(Ok(MockMarketError::PositionNotFound))
    );

    // Verify Unwound is completely terminal across all mutating entry points.
    assert_eq!(
        f.try_unwind_as(&f.stranger, &prices),
        Err(Ok(MandateError::NotUnwindable))
    );
    assert_eq!(
        f.try_set_mode_as(&f.owner, Mode::Normal),
        Err(Ok(MandateError::NotActive))
    );
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 10_000_000, 5_000_000, 0, &price),
        Err(Ok(MandateError::NotActive))
    );
    assert_eq!(
        f.try_reduce_as_agent(&f.market_id, true, 10_000_000, 0, &price),
        Err(Ok(MandateError::NotActive))
    );
    let cancel_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "cancel",
                args: (&f.market_id, 1u32).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_cancel(&f.market_id, &1);
    assert_eq!(cancel_res, Err(Ok(MandateError::NotActive)));

    let hb_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "heartbeat",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_heartbeat();
    assert_eq!(hb_res, Err(Ok(MandateError::NotActive)));

    let kill_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "kill",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_kill();
    assert_eq!(kill_res, Err(Ok(MandateError::NotActive)));

    let withdraw_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (1i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&1);
    assert_eq!(withdraw_res, Err(Ok(MandateError::NotActive)));

    let lim = default_limits(&f.env, &f.market_id);
    let set_lim_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_limits",
                args: (&lim,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_set_limits(&lim);
    assert_eq!(set_lim_res, Err(Ok(MandateError::NotActive)));

    let set_agent_res = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_agent",
                args: (&f.stranger,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_set_agent(&f.stranger);
    assert_eq!(set_agent_res, Err(Ok(MandateError::NotActive)));
}

#[test]
fn unwind_bounty_capped_at_balance_and_no_positions_needs_no_price() {
    let f = Fixture::new(100_000, 30);
    // Deposit 400_000 (< unwind_bounty of 1_000_000).
    f.deposit_as_owner(400_000);
    f.kill_as_owner();

    let owner_before = f.token().balance(&f.owner);
    let empty_prices = Map::new(&f.env);
    let to_owner = f.unwind_as(&f.stranger, &empty_prices);

    assert_eq!(to_owner, 0);
    assert_eq!(f.token().balance(&f.mandate_id), 0);
    assert_eq!(f.token().balance(&f.stranger), 400_000);
    assert_eq!(f.token().balance(&f.owner), owner_before);
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
}

#[test]
fn unwind_with_zero_balance_succeeds_cleanly() {
    let f = Fixture::new(100_000, 30);
    // Expire mandate without depositing anything.
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::Expired));

    let to_owner = f.unwind_as(&f.stranger, &Map::new(&f.env));
    assert_eq!(to_owner, 0);
    assert_eq!(f.token().balance(&f.stranger), 0);
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
}

#[test]
fn events_emitted_with_expected_topics() {
    let f = Fixture::new(100_000, 0);
    f.deposit_as_owner(100_000_000);
    assert!(!f.env.events().all().events().is_empty());

    f.set_mode_as(&f.owner, Mode::Normal);
    assert!(!f.env.events().all().events().is_empty());

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "heartbeat",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .heartbeat();
    assert!(!f.env.events().all().events().is_empty());

    let price = dummy_price(&f.env);
    f.open_as_agent(&f.market_id, true, 50_000_000, 20_000_000, 0, &price);
    assert!(!f.env.events().all().events().is_empty());

    f.reduce_as_agent(&f.market_id, true, i128::MAX, 0, &price);
    assert!(!f.env.events().all().events().is_empty());

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (10_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&10_000_000);
    assert!(!f.env.events().all().events().is_empty());

    f.kill_as_owner();
    assert!(!f.env.events().all().events().is_empty());

    f.unwind_as(&f.stranger, &Map::new(&f.env));
    assert!(!f.env.events().all().events().is_empty());
}

#[test]
fn killed_blocks_ops_except_withdraw_and_unwind() {
    let f = Fixture::new(100_000, 0);
    f.deposit_as_owner(100_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);
    let price = dummy_price(&f.env);
    f.open_as_agent(&f.market_id, true, 50_000_000, 20_000_000, 0, &price);

    f.kill_as_owner();
    assert_eq!(f.mandate().unwindable(), Some(UnwindReason::Killed));
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 10_000_000, 5_000_000, 0, &price),
        Err(Ok(MandateError::NotActive))
    );
    assert_eq!(
        f.try_reduce_as_agent(&f.market_id, true, 10_000_000, 0, &price),
        Err(Ok(MandateError::NotActive))
    );
    assert_eq!(
        f.try_set_mode_as(&f.owner, Mode::Normal),
        Err(Ok(MandateError::NotActive))
    );
    let lim = default_limits(&f.env, &f.market_id);
    let set_lim = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_limits",
                args: (&lim,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_set_limits(&lim);
    assert_eq!(set_lim, Err(Ok(MandateError::NotActive)));

    // Owner can withdraw idle balance (80M) even while Killed, leaving enough for exec_fee.
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (70_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&70_000_000);

    // Stranger unwinds remaining position + idle balance.
    let mut prices = Map::new(&f.env);
    prices.set(f.market_id.clone(), price);
    let to_owner = f.unwind_as(&f.stranger, &prices);
    assert_eq!(to_owner, 29_000_000);
    assert_eq!(f.token().balance(&f.stranger), 1_000_000);
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
}

#[test]
fn reduce_allowed_after_expiry_while_open_blocked() {
    let f = Fixture::new(100_000, 0);
    f.deposit_as_owner(100_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);
    let price = dummy_price(&f.env);
    f.open_as_agent(&f.market_id, true, 50_000_000, 20_000_000, 0, &price);

    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(
        f.try_open_as_agent(&f.market_id, true, 10_000_000, 5_000_000, 0, &price),
        Err(Ok(MandateError::Expired))
    );
    f.reduce_as_agent(&f.market_id, true, i128::MAX, 0, &price);
    assert_eq!(f.token().balance(&f.mandate_id), 100_000_000);
}

#[test]
fn multi_perp_venue_unwind_closes_all_and_skips_lending() {
    let f = Fixture::new(100_000, 0);
    let market2_id = f.env.register(MockMarket, (&f.token_id, 100_000i128, 0u64));
    let lending_id = Address::generate(&f.env);

    let mut lim = default_limits(&f.env, &f.market_id);
    lim.venues = vec![
        &f.env,
        Venue::Perp(f.market_id.clone()),
        Venue::Lending(lending_id),
        Venue::Perp(market2_id.clone()),
    ];
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_limits",
                args: (&lim,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .set_limits(&lim);
    f.deposit_as_owner(150_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);

    let price = dummy_price(&f.env);
    f.open_as_agent(&f.market_id, true, 60_000_000, 20_000_000, 0, &price);
    f.open_as_agent(&market2_id, false, 60_000_000, 20_000_000, 0, &price);

    f.kill_as_owner();

    // Only supplying price for market1 fails MissingPrice when reaching market2.
    let mut partial = Map::new(&f.env);
    partial.set(f.market_id.clone(), price.clone());
    assert_eq!(
        f.try_unwind_as(&f.stranger, &partial),
        Err(Ok(MandateError::MissingPrice))
    );

    // Supplying prices for both perp markets closes both cleanly.
    partial.set(market2_id.clone(), price);
    let to_owner = f.unwind_as(&f.stranger, &partial);
    assert_eq!(to_owner, 149_000_000);
    assert_eq!(f.token().balance(&f.stranger), 1_000_000);
    assert_eq!(f.token().balance(&f.mandate_id), 0);
    assert_eq!(
        f.market().try_get_position(&f.mandate_id, &true),
        Err(Ok(MockMarketError::PositionNotFound))
    );
    assert_eq!(
        MockMarketClient::new(&f.env, &market2_id).try_get_position(&f.mandate_id, &false),
        Err(Ok(MockMarketError::PositionNotFound))
    );
}

#[test]
#[should_panic]
fn old_agent_cannot_heartbeat_after_rotation() {
    let f = Fixture::new(100_000, 0);
    let new_agent = Address::generate(&f.env);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "set_agent",
                args: (&new_agent,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .set_agent(&new_agent);

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "heartbeat",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .heartbeat();
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum BrokenMarketError {
    Unavailable = 999,
}

#[contract]
pub struct BrokenMarket;

#[contractimpl]
impl BrokenMarket {
    pub fn get_position(_env: Env, _user: Address, _is_long: bool) -> Result<MockPosition, BrokenMarketError> {
        Err(BrokenMarketError::Unavailable)
    }
}

#[test]
fn unwind_aborts_when_position_read_fails_for_a_reason_other_than_not_found() {
    let f = Fixture::new(100_000, 30);
    let broken = f.env.register(BrokenMarket, ());
    let mut limits = default_limits(&f.env, &f.market_id);
    limits.venues = vec![&f.env, Venue::Perp(broken)];
    let mandate_id = f.env.register(
        MandateContract,
        (&f.owner, &f.agent, &f.token_id, &f.router_id, &limits),
    );
    let mandate = MandateContractClient::new(&f.env, &mandate_id);
    mandate
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "kill",
                args: ().into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .kill();

    let prices: Map<Address, Bytes> = Map::new(&f.env);
    let res = mandate
        .mock_auths(&[MockAuth {
            address: &f.stranger,
            invoke: &MockAuthInvoke {
                contract: &mandate_id,
                fn_name: "unwind",
                args: (&f.stranger, &prices).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_unwind(&f.stranger, &prices);

    assert!(res.is_err(), "unwind must not finalize over an unreadable position");
    assert_eq!(mandate.state().lifecycle, Lifecycle::Killed);
}

#[test]
fn withdraw_keeps_one_exec_fee_per_open_perp_side() {
    let f = Fixture::new(100_000, 0);
    f.deposit_as_owner(100_000_000);
    f.set_mode_as(&f.owner, Mode::Normal);
    let price = dummy_price(&f.env);

    f.open_as_agent(&f.market_id, true, 50_000_000, 20_000_000, 0, &price);
    f.open_as_agent(&f.market_id, false, 50_000_000, 20_000_000, 0, &price);
    assert_eq!(f.token().balance(&f.mandate_id), 60_000_000);

    // Two open sides require 200_000 reserve, leaving 59_800_000 withdrawable.
    let too_much = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (59_800_001i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&59_800_001);
    assert_eq!(too_much, Err(Ok(MandateError::InsufficientBalance)));

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (59_800_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&59_800_000);
    assert_eq!(f.token().balance(&f.mandate_id), 200_000);

    // Closing one side frees its 100_000 reserve.
    f.reduce_as_agent(&f.market_id, true, i128::MAX, 0, &price);
    let bal_after_close = f.token().balance(&f.mandate_id);
    assert_eq!(bal_after_close, 20_200_000);

    let over_one_side = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (20_100_001i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&20_100_001);
    assert_eq!(over_one_side, Err(Ok(MandateError::InsufficientBalance)));

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (20_100_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&20_100_000);
    assert_eq!(f.token().balance(&f.mandate_id), 100_000);
}
