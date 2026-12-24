use super::*;
use crate::tests::{MockMarket, MockMarketClient, MockRouter};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token, vec, Address, Bytes, Env, IntoVal, Map, Symbol, Val, Vec,
};

#[contracttype]
#[derive(Clone)]
enum MockPoolKey {
    Assets,
    BRate(Address),
    DRate(Address),
    Positions(Address),
    WithdrawCount,
    SkipDestMint,
}

#[contract]
pub struct MockBlendPool;

#[contractimpl]
impl MockBlendPool {
    pub fn __constructor(env: Env, assets: Vec<Address>, b_rate: i128, d_rate: i128) {
        env.storage().instance().set(&MockPoolKey::Assets, &assets);
        for asset in assets.iter() {
            env.storage()
                .instance()
                .set(&MockPoolKey::BRate(asset.clone()), &b_rate);
            env.storage()
                .instance()
                .set(&MockPoolKey::DRate(asset), &d_rate);
        }
        env.storage().instance().set(&MockPoolKey::WithdrawCount, &0u32);
        env.storage()
            .instance()
            .set(&MockPoolKey::SkipDestMint, &false);
    }

    pub fn set_rates(env: Env, asset: Address, b_rate: i128, d_rate: i128) {
        env.storage()
            .instance()
            .set(&MockPoolKey::BRate(asset.clone()), &b_rate);
        env.storage()
            .instance()
            .set(&MockPoolKey::DRate(asset), &d_rate);
    }

    pub fn set_skip_dest_mint(env: Env, skip: bool) {
        env.storage()
            .instance()
            .set(&MockPoolKey::SkipDestMint, &skip);
    }

    pub fn seed_position(env: Env, user: Address, pos: blend::Positions) {
        env.storage()
            .persistent()
            .set(&MockPoolKey::Positions(user), &pos);
    }

    pub fn withdraw_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&MockPoolKey::WithdrawCount)
            .unwrap_or(0)
    }

    pub fn get_reserve_list(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&MockPoolKey::Assets)
            .unwrap()
    }

    pub fn get_reserve(env: Env, asset: Address) -> blend::Reserve {
        let assets = Self::get_reserve_list(env.clone());
        let index = assets
            .first_index_of(asset.clone())
            .expect("asset not in mock pool");
        let b_rate: i128 = env
            .storage()
            .instance()
            .get(&MockPoolKey::BRate(asset.clone()))
            .unwrap();
        let d_rate: i128 = env
            .storage()
            .instance()
            .get(&MockPoolKey::DRate(asset.clone()))
            .unwrap();
        let mut config: Map<Symbol, Val> = Map::new(&env);
        config.set(Symbol::new(&env, "index"), index.into_val(&env));
        blend::Reserve {
            asset,
            config,
            data: blend::ReserveData {
                b_rate,
                b_supply: 1_000_000_000_000,
                backstop_credit: 0,
                d_rate,
                d_supply: 100_000_000_000,
                ir_mod: 10_000_000,
                last_time: 0,
            },
            scalar: 10_000_000,
        }
    }

    pub fn get_positions(env: Env, address: Address) -> blend::Positions {
        env.storage()
            .persistent()
            .get(&MockPoolKey::Positions(address))
            .unwrap_or(blend::Positions {
                collateral: Map::new(&env),
                liabilities: Map::new(&env),
                supply: Map::new(&env),
            })
    }

    fn apply_requests(
        env: &Env,
        from: &Address,
        spender: &Address,
        to: &Address,
        requests: &Vec<blend::Request>,
        use_allowance: bool,
    ) -> blend::Positions {
        let pool_addr = env.current_contract_address();
        let assets = Self::get_reserve_list(env.clone());
        let mut pos = Self::get_positions(env.clone(), from.clone());

        for req in requests.iter() {
            let idx = assets
                .first_index_of(req.address.clone())
                .expect("unknown asset");
            let b_rate: i128 = env
                .storage()
                .instance()
                .get(&MockPoolKey::BRate(req.address.clone()))
                .unwrap();
            let d_rate: i128 = env
                .storage()
                .instance()
                .get(&MockPoolKey::DRate(req.address.clone()))
                .unwrap();
            let tok = token::Client::new(env, &req.address);

            match req.request_type {
                blend::SUPPLY => {
                    if use_allowance {
                        tok.transfer_from(&pool_addr, spender, &pool_addr, &req.amount);
                    } else {
                        tok.transfer(spender, &pool_addr, &req.amount);
                    }
                    let shares = req.amount * blend::RATE_SCALE / b_rate;
                    let cur = pos.supply.get(idx).unwrap_or(0);
                    pos.supply.set(idx, cur + shares);
                }
                blend::WITHDRAW => {
                    let count: u32 = env
                        .storage()
                        .instance()
                        .get(&MockPoolKey::WithdrawCount)
                        .unwrap_or(0);
                    env.storage()
                        .instance()
                        .set(&MockPoolKey::WithdrawCount, &(count + 1));
                    let cur = pos.supply.get(idx).unwrap_or(0);
                    let max_out = blend::floor_underlying(cur, b_rate);
                    let actual_out = req.amount.min(max_out);
                    let burn_shares = if actual_out >= max_out {
                        cur
                    } else {
                        (actual_out * blend::RATE_SCALE + b_rate - 1) / b_rate
                    };
                    let next = cur - burn_shares;
                    if next <= 0 {
                        pos.supply.remove(idx);
                    } else {
                        pos.supply.set(idx, next);
                    }
                    if actual_out > 0 {
                        tok.transfer(&pool_addr, to, &actual_out);
                    }
                }
                blend::SUPPLY_COLLATERAL => {
                    if use_allowance {
                        tok.transfer_from(&pool_addr, spender, &pool_addr, &req.amount);
                    } else {
                        tok.transfer(spender, &pool_addr, &req.amount);
                    }
                    let skip: bool = env
                        .storage()
                        .instance()
                        .get(&MockPoolKey::SkipDestMint)
                        .unwrap_or(false);
                    if !skip {
                        let shares = req.amount * blend::RATE_SCALE / b_rate;
                        let cur = pos.collateral.get(idx).unwrap_or(0);
                        pos.collateral.set(idx, cur + shares);
                    }
                }
                blend::WITHDRAW_COLLATERAL => {
                    let cur = pos.collateral.get(idx).unwrap_or(0);
                    let max_out = blend::floor_underlying(cur, b_rate);
                    let actual_out = req.amount.min(max_out);
                    let burn_shares = if actual_out >= max_out {
                        cur
                    } else {
                        (actual_out * blend::RATE_SCALE + b_rate - 1) / b_rate
                    };
                    let next = cur - burn_shares;
                    if next <= 0 {
                        pos.collateral.remove(idx);
                    } else {
                        pos.collateral.set(idx, next);
                    }
                    if actual_out > 0 {
                        tok.transfer(&pool_addr, to, &actual_out);
                    }
                }
                blend::BORROW => {
                    let shares = (req.amount * blend::RATE_SCALE + d_rate - 1) / d_rate;
                    let cur = pos.liabilities.get(idx).unwrap_or(0);
                    pos.liabilities.set(idx, cur + shares);
                    tok.transfer(&pool_addr, to, &req.amount);
                }
                blend::REPAY => {
                    let cur = pos.liabilities.get(idx).unwrap_or(0);
                    let exact_debt = blend::ceil_underlying(cur, d_rate);
                    let actual_in = req.amount.min(exact_debt);
                    let burn_shares = if actual_in >= exact_debt {
                        cur
                    } else {
                        actual_in * blend::RATE_SCALE / d_rate
                    };
                    if actual_in > 0 {
                        if use_allowance {
                            tok.transfer_from(&pool_addr, spender, &pool_addr, &actual_in);
                        } else {
                            tok.transfer(spender, &pool_addr, &actual_in);
                        }
                    }
                    let next = cur - burn_shares;
                    if next <= 0 {
                        pos.liabilities.remove(idx);
                    } else {
                        pos.liabilities.set(idx, next);
                    }
                }
                _ => panic!("unsupported request_type"),
            }
        }

        env.storage()
            .persistent()
            .set(&MockPoolKey::Positions(from.clone()), &pos);
        pos
    }

    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<blend::Request>,
    ) -> blend::Positions {
        from.require_auth();
        if spender != from {
            spender.require_auth();
        }
        Self::apply_requests(&env, &from, &spender, &to, &requests, false)
    }

    pub fn submit_with_allowance(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<blend::Request>,
    ) -> blend::Positions {
        from.require_auth();
        if spender != from {
            spender.require_auth();
        }
        Self::apply_requests(&env, &from, &spender, &to, &requests, true)
    }

    pub fn flash_loan(
        env: Env,
        from: Address,
        flash_loan: blend::FlashLoan,
        requests: Vec<blend::Request>,
    ) -> blend::Positions {
        from.require_auth();
        let pool_addr = env.current_contract_address();
        let assets = Self::get_reserve_list(env.clone());
        let debt_idx = assets
            .first_index_of(flash_loan.asset.clone())
            .expect("flash asset not found");
        let d_rate: i128 = env
            .storage()
            .instance()
            .get(&MockPoolKey::DRate(flash_loan.asset.clone()))
            .unwrap();

        let mut pos = Self::get_positions(env.clone(), from.clone());
        let debt_shares = (flash_loan.amount * blend::RATE_SCALE + d_rate - 1) / d_rate;
        let cur = pos.liabilities.get(debt_idx).unwrap_or(0);
        pos.liabilities.set(debt_idx, cur + debt_shares);
        env.storage()
            .persistent()
            .set(&MockPoolKey::Positions(from.clone()), &pos);

        token::Client::new(&env, &flash_loan.asset).transfer(
            &pool_addr,
            &flash_loan.contract,
            &flash_loan.amount,
        );

        let _: Val = env.invoke_contract(
            &flash_loan.contract,
            &Symbol::new(&env, "exec_op"),
            vec![
                &env,
                from.into_val(&env),
                flash_loan.asset.into_val(&env),
                flash_loan.amount.into_val(&env),
                0i128.into_val(&env),
            ],
        );

        Self::apply_requests(&env, &from, &from, &from, &requests, true)
    }
}

#[contract]
pub struct MockPortageReceiver;

#[contractimpl]
impl MockPortageReceiver {
    pub fn __constructor(env: Env, source_pool: Address) {
        env.storage()
            .instance()
            .set(&symbol_short!("source"), &source_pool);
    }

    pub fn exec_op(env: Env, caller: Address, token: Address, amount: i128, fee: i128) {
        caller.require_auth();
        assert!(amount > 0 && fee == 0);
        let source: Address = env
            .storage()
            .instance()
            .get(&symbol_short!("source"))
            .unwrap();
        let pool = blend::PoolClient::new(&env, &source);
        let positions = pool.get_positions(&caller);
        let assets = pool.get_reserve_list();

        let mut requests = vec![
            &env,
            blend::Request {
                address: token.clone(),
                amount,
                request_type: blend::REPAY,
            },
        ];
        for (index, shares) in positions.collateral.iter() {
            let address = assets.get(index).unwrap();
            let rate = pool.get_reserve(&address).data.b_rate;
            requests.push_back(blend::Request {
                address,
                amount: blend::withdrawal_limit(shares, rate),
                request_type: blend::WITHDRAW_COLLATERAL,
            });
        }

        let receiver = env.current_contract_address();
        let debt = token::Client::new(&env, &token);
        debt.approve(&receiver, &source, &amount, &(env.ledger().sequence() + 1));
        pool.submit_with_allowance(&caller, &receiver, &caller, &requests);

        let surplus = debt.balance(&receiver);
        if surplus > 0 {
            debt.transfer(&receiver, &caller, &surplus);
        }
    }
}

struct LendingFixture {
    env: Env,
    owner: Address,
    agent: Address,
    stranger: Address,
    usdc_id: Address,
    xlm_id: Address,
    market_id: Address,
    pool1_id: Address,
    pool2_id: Address,
    receiver_id: Address,
    mandate_id: Address,
}

impl LendingFixture {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|l| {
            l.sequence_number = 100;
            l.timestamp = 1_797_600_000;
        });

        let admin = Address::generate(&env);
        let usdc_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let xlm_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();

        let owner = Address::generate(&env);
        let agent = Address::generate(&env);
        let stranger = Address::generate(&env);

        let market_id = env.register(MockMarket, (&usdc_id, 100_000i128, 0u64));
        let router_id = env.register(MockRouter, ());

        let assets = vec![&env, xlm_id.clone(), usdc_id.clone()];
        let pool1_id = env.register(
            MockBlendPool,
            (&assets, 1_100_000_000_000i128, 1_200_000_000_000i128),
        );
        let pool2_id = env.register(
            MockBlendPool,
            (&assets, 1_050_000_000_000i128, 1_150_000_000_000i128),
        );
        let receiver_id = env.register(MockPortageReceiver, (&pool1_id,));

        let usdc_sac = token::StellarAssetClient::new(&env, &usdc_id);
        let xlm_sac = token::StellarAssetClient::new(&env, &xlm_id);
        for (to, amt) in [
            (&owner, 5_000_000_000i128),
            (&pool1_id, 50_000_000_000i128),
            (&pool2_id, 50_000_000_000i128),
        ] {
            usdc_sac
                .mock_auths(&[MockAuth {
                    address: &admin,
                    invoke: &MockAuthInvoke {
                        contract: &usdc_id,
                        fn_name: "mint",
                        args: (to, amt).into_val(&env),
                        sub_invokes: &[],
                    },
                }])
                .mint(to, &amt);
        }
        xlm_sac
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &xlm_id,
                    fn_name: "mint",
                    args: (&owner, 50_000_000_000i128).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .mint(&owner, &50_000_000_000);

        let limits = Limits {
            venues: vec![
                &env,
                Venue::Perp(market_id.clone()),
                Venue::Lending(pool1_id.clone()),
                Venue::Lending(pool2_id.clone()),
                Venue::Refinancer(receiver_id.clone()),
            ],
            max_order_notional: 200_000_000,
            max_position_notional: 300_000_000,
            max_leverage_bps: 50_000,
            expires_at_ledger: 1_000,
            heartbeat_ledgers: 12,
            unwind_bounty: 1_000_000,
        };
        let mandate_id = env.register(
            MandateContract,
            (&owner, &agent, &usdc_id, &router_id, &limits),
        );

        Self {
            env,
            owner,
            agent,
            stranger,
            usdc_id,
            xlm_id,
            market_id,
            pool1_id,
            pool2_id,
            receiver_id,
            mandate_id,
        }
    }

    fn mandate(&self) -> MandateContractClient<'_> {
        MandateContractClient::new(&self.env, &self.mandate_id)
    }

    fn usdc(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.usdc_id)
    }

    fn xlm(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.xlm_id)
    }

    fn pool1(&self) -> MockBlendPoolClient<'_> {
        MockBlendPoolClient::new(&self.env, &self.pool1_id)
    }

    fn pool2(&self) -> MockBlendPoolClient<'_> {
        MockBlendPoolClient::new(&self.env, &self.pool2_id)
    }

    fn market(&self) -> MockMarketClient<'_> {
        MockMarketClient::new(&self.env, &self.market_id)
    }

    fn price(&self) -> Bytes {
        Bytes::from_slice(&self.env, &[1u8; 352])
    }

    fn deposit(&self, amount: i128) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "deposit",
                    args: (amount,).into_val(&self.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: &self.usdc_id,
                        fn_name: "transfer",
                        args: (&self.owner, &self.mandate_id, amount).into_val(&self.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .deposit(&amount);
    }

    fn set_mode(&self, caller: &Address, to: Mode) {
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

    fn supply_idle(&self, pool: &Address, amount: i128) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "supply_idle",
                    args: (pool, amount).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .supply_idle(pool, &amount);
    }

    fn try_supply_idle(
        &self,
        pool: &Address,
        amount: i128,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "supply_idle",
                    args: (pool, amount).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_supply_idle(pool, &amount)
    }

    fn recall_idle(&self, caller: &Address, pool: &Address, amount: i128) -> i128 {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: caller,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "recall_idle",
                    args: (caller, pool, amount).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .recall_idle(caller, pool, &amount)
    }

    fn try_recall_idle(
        &self,
        caller: &Address,
        pool: &Address,
        amount: i128,
    ) -> Result<Result<i128, soroban_sdk::Error>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: caller,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "recall_idle",
                    args: (caller, pool, amount).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_recall_idle(caller, pool, &amount)
    }

    fn open_funded(
        &self,
        pool: &Address,
        market: &Address,
        is_long: bool,
        notional: i128,
        margin: i128,
    ) -> u32 {
        let price = self.price();
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "open_funded",
                    args: (pool, market, is_long, notional, margin, 0i128, &price)
                        .into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .open_funded(pool, market, &is_long, &notional, &margin, &0, &price)
    }

    fn try_open_funded(
        &self,
        pool: &Address,
        market: &Address,
        is_long: bool,
        notional: i128,
        margin: i128,
    ) -> Result<Result<u32, soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        let price = self.price();
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "open_funded",
                    args: (pool, market, is_long, notional, margin, 0i128, &price)
                        .into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_open_funded(pool, market, &is_long, &notional, &margin, &0, &price)
    }

    fn open_loan(&self, pool: &Address, collateral: &Address, collat_amt: i128, borrow_amt: i128) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "open_loan",
                    args: (pool, collateral, collat_amt, borrow_amt).into_val(&self.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: collateral,
                        fn_name: "transfer",
                        args: (&self.owner, &self.mandate_id, collat_amt).into_val(&self.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .open_loan(pool, collateral, &collat_amt, &borrow_amt);
    }

    fn try_open_loan(
        &self,
        pool: &Address,
        collateral: &Address,
        collat_amt: i128,
        borrow_amt: i128,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "open_loan",
                    args: (pool, collateral, collat_amt, borrow_amt).into_val(&self.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: collateral,
                        fn_name: "transfer",
                        args: (&self.owner, &self.mandate_id, collat_amt).into_val(&self.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .try_open_loan(pool, collateral, &collat_amt, &borrow_amt)
    }

    fn close_loan(&self, top_up: i128) {
        let sub = if top_up > 0 {
            [MockAuthInvoke {
                contract: &self.usdc_id,
                fn_name: "transfer",
                args: (&self.owner, &self.mandate_id, top_up).into_val(&self.env),
                sub_invokes: &[],
            }]
        } else {
            [MockAuthInvoke {
                contract: &self.usdc_id,
                fn_name: "transfer",
                args: (&self.owner, &self.mandate_id, 0i128).into_val(&self.env),
                sub_invokes: &[],
            }]
        };
        let sub_slice: &[MockAuthInvoke] = if top_up > 0 { &sub[..1] } else { &[] };
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "close_loan",
                    args: (top_up,).into_val(&self.env),
                    sub_invokes: sub_slice,
                },
            }])
            .close_loan(&top_up);
    }

    fn try_close_loan(
        &self,
        top_up: i128,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        let sub = [MockAuthInvoke {
            contract: &self.usdc_id,
            fn_name: "transfer",
            args: (&self.owner, &self.mandate_id, top_up).into_val(&self.env),
            sub_invokes: &[],
        }];
        let sub_slice: &[MockAuthInvoke] = if top_up > 0 { &sub[..1] } else { &[] };
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.owner,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "close_loan",
                    args: (top_up,).into_val(&self.env),
                    sub_invokes: sub_slice,
                },
            }])
            .try_close_loan(&top_up)
    }

    fn refinance(&self, to_pool: &Address, receiver: &Address) {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "refinance",
                    args: (to_pool, receiver).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .refinance(to_pool, receiver);
    }

    fn try_refinance(
        &self,
        to_pool: &Address,
        receiver: &Address,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<MandateError, soroban_sdk::InvokeError>>
    {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.agent,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "refinance",
                    args: (to_pool, receiver).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_refinance(to_pool, receiver)
    }

    fn kill(&self) {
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

    fn unwind(&self, prices: &Map<Address, Bytes>) -> i128 {
        self.mandate()
            .mock_auths(&[MockAuth {
                address: &self.stranger,
                invoke: &MockAuthInvoke {
                    contract: &self.mandate_id,
                    fn_name: "unwind",
                    args: (&self.stranger, prices).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .unwind(&self.stranger, prices)
    }
}

#[test]
fn supply_and_recall_idle_mode_lifecycle_and_errors() {
    let f = LendingFixture::new();
    f.deposit(200_000_000);

    // Stopped -> supply_idle ModeForbids
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 50_000_000),
        Err(Ok(MandateError::ModeForbids))
    );
    f.set_mode(&f.owner, Mode::ReduceOnly);
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 50_000_000),
        Err(Ok(MandateError::ModeForbids))
    );
    f.set_mode(&f.owner, Mode::Paused);
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 50_000_000),
        Err(Ok(MandateError::ModeForbids))
    );

    f.set_mode(&f.owner, Mode::Normal);

    let unknown_pool = Address::generate(&f.env);
    assert_eq!(
        f.try_supply_idle(&unknown_pool, 50_000_000),
        Err(Ok(MandateError::VenueNotAllowed))
    );
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 0),
        Err(Ok(MandateError::InsufficientBalance))
    );
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 200_000_001),
        Err(Ok(MandateError::InsufficientBalance))
    );
    assert_eq!(f.mandate().idle_supplied(&f.pool1_id), 0);

    f.supply_idle(&f.pool1_id, 150_000_000);
    assert_eq!(f.usdc().balance(&f.mandate_id), 50_000_000);
    assert!(f.mandate().idle_supplied(&f.pool1_id) >= 149_999_999);

    // Stranger rejected from recall_idle
    assert_eq!(
        f.try_recall_idle(&f.stranger, &f.pool1_id, 10_000_000),
        Err(Ok(MandateError::NotOwner))
    );
    // Pool not in IdlePools rejected
    assert_eq!(
        f.try_recall_idle(&f.owner, &f.pool2_id, 10_000_000),
        Err(Ok(MandateError::VenueNotAllowed))
    );
    assert_eq!(
        f.try_recall_idle(&f.owner, &f.pool1_id, 0),
        Err(Ok(MandateError::InsufficientBalance))
    );

    // recall_idle works in Stopped, Paused, ReduceOnly, and Killed
    f.set_mode(&f.owner, Mode::Stopped);
    let r1 = f.recall_idle(&f.agent, &f.pool1_id, 20_000_000);
    assert_eq!(r1, 20_000_000);
    assert_eq!(f.usdc().balance(&f.mandate_id), 70_000_000);

    f.kill();
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 10_000_000),
        Err(Ok(MandateError::NotActive))
    );
    let r2 = f.recall_idle(&f.owner, &f.pool1_id, i128::MAX);
    assert!(r2 >= 129_999_998);
    assert_eq!(f.mandate().idle_supplied(&f.pool1_id), 0);

    // After full recall, pool removed from IdlePools
    assert_eq!(
        f.try_recall_idle(&f.owner, &f.pool1_id, 1),
        Err(Ok(MandateError::VenueNotAllowed))
    );

    f.unwind(&Map::new(&f.env));
    assert_eq!(
        f.try_recall_idle(&f.owner, &f.pool1_id, 1),
        Err(Ok(MandateError::NotActive))
    );
}

#[test]
fn supply_idle_blocked_when_expired() {
    let f = LendingFixture::new();
    f.deposit(100_000_000);
    f.set_mode(&f.owner, Mode::Normal);
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(
        f.try_supply_idle(&f.pool1_id, 10_000_000),
        Err(Ok(MandateError::Expired))
    );
}

#[test]
fn open_funded_withdraws_exact_shortfall_and_nothing_when_balance_is_enough() {
    let f = LendingFixture::new();
    f.deposit(200_000_000);
    f.set_mode(&f.owner, Mode::Normal);
    f.supply_idle(&f.pool1_id, 180_000_000);
    // Liquid balance = 20_000_000 (2 USDC), supplied ~ 180_000_000 (18 USDC).
    assert_eq!(f.usdc().balance(&f.mandate_id), 20_000_000);

    // Open needing margin 10M + exec_fee 0.1M = 10.1M <= 20M -> zero Blend withdraws!
    assert_eq!(f.pool1().withdraw_count(), 0);
    f.open_funded(&f.pool1_id, &f.market_id, true, 50_000_000, 10_000_000);
    assert_eq!(f.pool1().withdraw_count(), 0);
    // MockMarket returns exec_fee to keeper (mandate), so net spent is margin = 10M.
    assert_eq!(f.usdc().balance(&f.mandate_id), 10_000_000);

    // Next open needs margin 30M + exec_fee 0.1M = 30.1M; balance = 10M -> shortfall = 20.1M.
    let supplied_before = f.mandate().idle_supplied(&f.pool1_id);
    f.open_funded(&f.pool1_id, &f.market_id, false, 100_000_000, 30_000_000);
    assert_eq!(f.pool1().withdraw_count(), 1);
    let supplied_after = f.mandate().idle_supplied(&f.pool1_id);
    // Withdrew 20.1M (exact shortfall), MockMarket kept 30M margin and refunded 0.1M exec_fee -> balance = 0.1M.
    assert_eq!(f.usdc().balance(&f.mandate_id), 100_000);
    assert!(supplied_before - supplied_after >= 20_100_000);
    assert!(supplied_before - supplied_after <= 20_100_002);
    assert_eq!(f.market().get_position(&f.mandate_id, &false).notional, 100_000_000);
}

#[test]
fn open_funded_enforces_every_open_cap_and_idle_pool_check() {
    let f = LendingFixture::new();
    f.deposit(200_000_000);
    f.set_mode(&f.owner, Mode::Normal);
    f.supply_idle(&f.pool1_id, 180_000_000);

    // Non-idle pool (even if allowlisted!) -> VenueNotAllowed
    assert_eq!(
        f.try_open_funded(&f.pool2_id, &f.market_id, true, 50_000_000, 15_000_000),
        Err(Ok(MandateError::VenueNotAllowed))
    );
    // Non-allowlisted market -> VenueNotAllowed
    let bad_market = Address::generate(&f.env);
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &bad_market, true, 50_000_000, 15_000_000),
        Err(Ok(MandateError::VenueNotAllowed))
    );
    // OrderTooLarge
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &f.market_id, true, 200_000_001, 100_000_000),
        Err(Ok(MandateError::OrderTooLarge))
    );
    // LeverageTooHigh
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &f.market_id, true, 100_000_000, 19_999_999),
        Err(Ok(MandateError::LeverageTooHigh))
    );
    // PositionTooLarge (open 200M then 150M > 300M)
    f.open_funded(&f.pool1_id, &f.market_id, true, 200_000_000, 50_000_000);
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &f.market_id, true, 150_000_000, 50_000_000),
        Err(Ok(MandateError::PositionTooLarge))
    );
    // ModeForbids in ReduceOnly
    f.set_mode(&f.agent, Mode::ReduceOnly);
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &f.market_id, false, 50_000_000, 15_000_000),
        Err(Ok(MandateError::ModeForbids))
    );
    // Expired
    f.set_mode(&f.owner, Mode::Normal);
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &f.market_id, false, 50_000_000, 15_000_000),
        Err(Ok(MandateError::Expired))
    );
}

#[test]
fn open_funded_insufficient_balance_when_idle_plus_liquid_too_low() {
    let f = LendingFixture::new();
    f.deposit(20_000_000);
    f.set_mode(&f.owner, Mode::Normal);
    f.supply_idle(&f.pool1_id, 15_000_000);
    // Need 30M margin + 0.1M fee = 30.1M, total liquid + idle = 20M -> InsufficientBalance.
    assert_eq!(
        f.try_open_funded(&f.pool1_id, &f.market_id, true, 100_000_000, 30_000_000),
        Err(Ok(MandateError::InsufficientBalance))
    );
}

#[test]
fn open_and_close_loan_errors_and_happy_path() {
    let f = LendingFixture::new();

    // NoLoan on close_loan
    assert_eq!(f.try_close_loan(0), Err(Ok(MandateError::NoLoan)));
    assert_eq!(f.mandate().loan(), None);

    // Invalid collateral == settlement token
    assert_eq!(
        f.try_open_loan(&f.pool1_id, &f.usdc_id, 100_000_000, 50_000_000),
        Err(Ok(MandateError::InvalidLimits))
    );
    // Non-allowlisted pool
    let bad_pool = Address::generate(&f.env);
    assert_eq!(
        f.try_open_loan(&bad_pool, &f.xlm_id, 8_000_000_000, 550_000_000),
        Err(Ok(MandateError::VenueNotAllowed))
    );

    // Owner can open loan even while Mode == Stopped
    let owner_xlm_before = f.xlm().balance(&f.owner);
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);
    assert_eq!(f.xlm().balance(&f.owner), owner_xlm_before - 8_000_000_000);
    assert_eq!(f.usdc().balance(&f.mandate_id), 550_000_000);

    let view = f.mandate().loan().expect("loan should exist");
    assert_eq!(view.pool, f.pool1_id);
    assert_eq!(view.collateral, f.xlm_id);
    assert!(view.collateral_amount >= 7_999_999_998);
    assert!(view.debt_amount >= 550_000_000);

    // Second loan rejected with LoanExists
    assert_eq!(
        f.try_open_loan(&f.pool2_id, &f.xlm_id, 1_000_000_000, 100_000_000),
        Err(Ok(MandateError::LoanExists))
    );

    // Accrue 10% debt interest: d_rate 1.2 -> 1.32 => debt grows by ~55 USDC
    f.pool1()
        .set_rates(&f.usdc_id, &1_100_000_000_000, &1_320_000_000_000);
    let view_accrued = f.mandate().loan().unwrap();
    assert!(view_accrued.debt_amount > 550_000_000);

    // Close without enough top_up -> InsufficientBalance
    assert_eq!(f.try_close_loan(0), Err(Ok(MandateError::InsufficientBalance)));

    // Close with sufficient top_up -> collateral goes straight back to owner
    let top_up = view_accrued.debt_amount - f.usdc().balance(&f.mandate_id) + 5_000_000;
    f.close_loan(top_up);
    assert_eq!(f.mandate().loan(), None);
    assert!(f.xlm().balance(&f.owner) >= owner_xlm_before - 2);
}

#[test]
fn close_loan_recalls_supplied_idle_before_asking_for_a_top_up() {
    let f = LendingFixture::new();
    f.set_mode(&f.owner, Mode::Normal);
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);
    f.supply_idle(&f.pool1_id, 549_000_000);
    let debt = f.mandate().loan().unwrap().debt_amount;
    let held = f.usdc().balance(&f.mandate_id) + f.mandate().idle_supplied(&f.pool1_id);

    f.close_loan(1_000);

    assert_eq!(f.mandate().loan(), None);
    let left = f.usdc().balance(&f.mandate_id) + f.mandate().idle_supplied(&f.pool1_id);
    assert!((left - (held + 1_000 - debt)).abs() <= 2);
}

#[test]
#[should_panic]
fn agent_cannot_open_loan() {
    let f = LendingFixture::new();
    f.set_mode(&f.owner, Mode::Normal);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "open_loan",
                args: (&f.pool1_id, &f.xlm_id, 8_000_000_000i128, 550_000_000i128)
                    .into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .open_loan(&f.pool1_id, &f.xlm_id, &8_000_000_000, &550_000_000);
}

#[test]
#[should_panic]
fn agent_cannot_close_loan() {
    let f = LendingFixture::new();
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);
    f.set_mode(&f.owner, Mode::Normal);
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "close_loan",
                args: (0i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .close_loan(&0);
}

#[test]
#[should_panic]
fn agent_cannot_withdraw_funds() {
    let f = LendingFixture::new();
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);
    f.set_mode(&f.owner, Mode::Normal);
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
fn unwind_with_idle_supply_perp_and_loan_clears_everything() {
    let f = LendingFixture::new();
    let owner_xlm_start = f.xlm().balance(&f.owner);
    f.deposit(100_000_000); // 10 USDC
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000); // +55 USDC -> 65 USDC
    f.set_mode(&f.owner, Mode::Normal);

    // Open a short hedge (margin 20 USDC) and supply 40 USDC idle to pool2
    let price = f.price();
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "open",
                args: (&f.market_id, false, 100_000_000i128, 200_000_000i128, 0i128, &price)
                    .into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .open(&f.market_id, &false, &100_000_000, &200_000_000, &0, &price);
    f.supply_idle(&f.pool2_id, 400_000_000);
    assert_eq!(f.usdc().balance(&f.mandate_id), 50_000_000);

    // Lapse heartbeat -> stranger unwinds everything in one tx
    f.env.ledger().with_mut(|l| l.sequence_number = 120);
    let owner_usdc_before = f.usdc().balance(&f.owner);
    let mut prices = Map::new(&f.env);
    prices.set(f.market_id.clone(), price);
    let to_owner = f.unwind(&prices);

    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
    assert_eq!(f.mandate().loan(), None);
    assert_eq!(f.mandate().idle_supplied(&f.pool2_id), 0);
    assert_eq!(f.usdc().balance(&f.mandate_id), 0);
    assert_eq!(f.usdc().balance(&f.stranger), 1_000_000);
    // 65 USDC total - 55 USDC debt - 0.1 USDC bounty ~ 9.9 USDC returned to owner
    assert!(to_owner >= 98_999_990 && to_owner <= 99_000_000);
    assert_eq!(f.usdc().balance(&f.owner), owner_usdc_before + to_owner);
    assert!(f.xlm().balance(&f.owner) >= owner_xlm_start - 2);
}

#[test]
fn unwind_partial_debt_repay_then_owner_close_loan_after_unwound() {
    let f = LendingFixture::new();
    let owner_xlm_start = f.xlm().balance(&f.owner);
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);

    // Owner withdraws 30 USDC leaving 25 USDC (< 55 USDC debt).
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "withdraw",
                args: (300_000_000i128,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&300_000_000);
    assert_eq!(f.usdc().balance(&f.mandate_id), 250_000_000);

    f.kill();
    let to_owner = f.unwind(&Map::new(&f.env));
    assert_eq!(to_owner, 0);
    assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
    assert_eq!(f.usdc().balance(&f.stranger), 1_000_000);
    assert_eq!(f.usdc().balance(&f.mandate_id), 0);

    // Loan record kept with reduced remaining debt (~30.1 USDC).
    let rem_loan = f.mandate().loan().expect("loan should remain after partial repay");
    assert!(rem_loan.debt_amount > 300_000_000 && rem_loan.debt_amount < 302_000_000);

    // Owner finishes with close_loan after Unwound, sending a small over-top-up to verify remainder returns to owner.
    let owner_usdc_before = f.usdc().balance(&f.owner);
    let overpay = 10_000_000i128;
    f.close_loan(rem_loan.debt_amount + overpay);
    assert_eq!(f.mandate().loan(), None);
    assert_eq!(f.usdc().balance(&f.mandate_id), 0);
    // Overpay was returned to owner because lifecycle is Unwound!
    assert_eq!(
        f.usdc().balance(&f.owner),
        owner_usdc_before - rem_loan.debt_amount
    );
    assert!(f.xlm().balance(&f.owner) >= owner_xlm_start - 2);
}

#[test]
fn refinance_success_and_error_paths() {
    let f = LendingFixture::new();
    f.set_mode(&f.owner, Mode::Normal);
    // NoLoan -> NoLoan
    assert_eq!(
        f.try_refinance(&f.pool2_id, &f.receiver_id),
        Err(Ok(MandateError::NoLoan))
    );

    f.set_mode(&f.owner, Mode::Stopped);
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);

    // Stopped -> ModeForbids
    assert_eq!(
        f.try_refinance(&f.pool2_id, &f.receiver_id),
        Err(Ok(MandateError::ModeForbids))
    );

    f.set_mode(&f.owner, Mode::Normal);

    // Same pool -> InvalidLimits
    assert_eq!(
        f.try_refinance(&f.pool1_id, &f.receiver_id),
        Err(Ok(MandateError::InvalidLimits))
    );
    // Non-allowlisted destination pool -> VenueNotAllowed
    let bad_pool = Address::generate(&f.env);
    assert_eq!(
        f.try_refinance(&bad_pool, &f.receiver_id),
        Err(Ok(MandateError::VenueNotAllowed))
    );
    // Non-allowlisted receiver -> VenueNotAllowed
    let bad_receiver = Address::generate(&f.env);
    assert_eq!(
        f.try_refinance(&f.pool2_id, &bad_receiver),
        Err(Ok(MandateError::VenueNotAllowed))
    );

    // Expired -> Expired
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(
        f.try_refinance(&f.pool2_id, &f.receiver_id),
        Err(Ok(MandateError::Expired))
    );
    f.env.ledger().with_mut(|l| l.sequence_number = 100);

    // Success: V2 (pool1) -> V2.1 (pool2) with exact Portage auth tree!
    f.refinance(&f.pool2_id, &f.receiver_id);

    let after = f.mandate().loan().expect("loan should exist on pool2");
    assert_eq!(after.pool, f.pool2_id);
    assert_eq!(after.collateral, f.xlm_id);
    assert!(after.collateral_amount >= 7_999_999_990);
    assert!(after.debt_amount >= 550_000_000);

    let src_pos = f.pool1().get_positions(&f.mandate_id);
    assert!(src_pos.liabilities.is_empty());
    assert!(src_pos.collateral.is_empty());
    assert_eq!(f.usdc().balance(&f.receiver_id), 0);

    // Killed -> NotActive
    f.kill();
    assert_eq!(
        f.try_refinance(&f.pool1_id, &f.receiver_id),
        Err(Ok(MandateError::NotActive))
    );
}

#[test]
fn refinance_rejects_incomplete_migration() {
    let f = LendingFixture::new();
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);
    f.set_mode(&f.owner, Mode::Normal);

    // Destination fails to mint collateral -> RefinanceIncomplete
    f.pool2().set_skip_dest_mint(&true);
    assert_eq!(
        f.try_refinance(&f.pool2_id, &f.receiver_id),
        Err(Ok(MandateError::RefinanceIncomplete))
    );
    // State rolled back cleanly to pool1
    assert_eq!(f.mandate().loan().unwrap().pool, f.pool1_id);
}

#[test]
fn set_limits_venue_in_use_all_three_cases() {
    let f = LendingFixture::new();
    let market2_id = f.env.register(MockMarket, (&f.usdc_id, 100_000i128, 0u64));
    f.deposit(200_000_000);
    f.set_mode(&f.owner, Mode::Normal);

    let try_set_limits = |venues: Vec<Venue>| {
        let lim = Limits {
            venues,
            max_order_notional: 200_000_000,
            max_position_notional: 300_000_000,
            max_leverage_bps: 50_000,
            expires_at_ledger: 1_000,
            heartbeat_ledgers: 12,
            unwind_bounty: 1_000_000,
        };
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
            .try_set_limits(&lim)
    };

    // Case 1: perp market with open position
    let price = f.price();
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "open",
                args: (&f.market_id, true, 50_000_000i128, 20_000_000i128, 0i128, &price)
                    .into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .open(&f.market_id, &true, &50_000_000, &20_000_000, &0, &price);

    assert_eq!(
        try_set_limits(vec![
            &f.env,
            Venue::Perp(market2_id.clone()),
            Venue::Lending(f.pool1_id.clone()),
            Venue::Lending(f.pool2_id.clone()),
            Venue::Refinancer(f.receiver_id.clone()),
        ]),
        Err(Ok(MandateError::VenueInUse))
    );

    // Close perp -> dropping market1 now allowed (we keep market1 and test case 2)
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "reduce",
                args: (&f.market_id, true, i128::MAX, 0i128, &price).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .reduce(&f.market_id, &true, &i128::MAX, &0, &price);

    // Case 2: pool in IdlePools
    f.supply_idle(&f.pool2_id, 50_000_000);
    assert_eq!(
        try_set_limits(vec![
            &f.env,
            Venue::Perp(f.market_id.clone()),
            Venue::Lending(f.pool1_id.clone()),
            Venue::Refinancer(f.receiver_id.clone()),
        ]),
        Err(Ok(MandateError::VenueInUse))
    );
    f.recall_idle(&f.owner, &f.pool2_id, i128::MAX);

    // Case 3: loan's pool
    f.open_loan(&f.pool1_id, &f.xlm_id, 8_000_000_000, 550_000_000);
    assert_eq!(
        try_set_limits(vec![
            &f.env,
            Venue::Perp(f.market_id.clone()),
            Venue::Lending(f.pool2_id.clone()),
            Venue::Refinancer(f.receiver_id.clone()),
        ]),
        Err(Ok(MandateError::VenueInUse))
    );

    // Dropping unused pool2 while loan is on pool1 succeeds!
    assert!(try_set_limits(vec![
        &f.env,
        Venue::Perp(f.market_id.clone()),
        Venue::Lending(f.pool1_id.clone()),
        Venue::Refinancer(f.receiver_id.clone()),
    ])
    .is_ok());
}

fn open_wallet_loan_on_pool(
    f: &LendingFixture,
    pool_id: &Address,
    collat_amt: i128,
    borrow_amt: i128,
) {
    let requests = vec![
        &f.env,
        blend::Request {
            address: f.xlm_id.clone(),
            amount: collat_amt,
            request_type: blend::SUPPLY_COLLATERAL,
        },
        blend::Request {
            address: f.usdc_id.clone(),
            amount: borrow_amt,
            request_type: blend::BORROW,
        },
    ];
    MockBlendPoolClient::new(&f.env, pool_id)
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: pool_id,
                fn_name: "submit",
                args: (&f.owner, &f.owner, &f.owner, &requests).into_val(&f.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &f.xlm_id,
                    fn_name: "transfer",
                    args: (&f.owner, pool_id, collat_amt).into_val(&f.env),
                    sub_invokes: &[],
                }],
            },
        }])
        .submit(&f.owner, &f.owner, &f.owner, &requests);
}

fn adopt_with_exact_auth(
    f: &LendingFixture,
    from_pool: &Address,
    to_pool: &Address,
    adopter_id: &Address,
    debt_limit: i128,
) {
    let src = MockBlendPoolClient::new(&f.env, from_pool);
    let pos = src.get_positions(&f.owner);
    let collat_shares = pos.collateral.get(0).unwrap();
    let collat_rate = src.get_reserve(&f.xlm_id).data.b_rate;
    let requests = vec![
        &f.env,
        blend::Request {
            address: f.usdc_id.clone(),
            amount: debt_limit,
            request_type: blend::REPAY,
        },
        blend::Request {
            address: f.xlm_id.clone(),
            amount: blend::withdrawal_limit(collat_shares, collat_rate),
            request_type: blend::WITHDRAW_COLLATERAL,
        },
    ];
    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "adopt_loan",
                args: (from_pool, to_pool, adopter_id, debt_limit).into_val(&f.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: from_pool,
                    fn_name: "submit_with_allowance",
                    args: (&f.owner, adopter_id, &f.mandate_id, &requests).into_val(&f.env),
                    sub_invokes: &[],
                }],
            },
        }])
        .adopt_loan(from_pool, to_pool, adopter_id, &debt_limit);
}

#[test]
fn adopt_loan_happy_path_with_real_adopter_and_exact_auth_tree() {
    use soroban_sdk::testutils::Events as _;

    let f = LendingFixture::new();
    let adopter_id = f.env.register(redline_adopter::AdopterContract, ());

    // Owner opens a regular wallet loan on pool1 (800 XLM / 55 USDC).
    open_wallet_loan_on_pool(&f, &f.pool1_id, 8_000_000_000, 550_000_000);

    // Owner also holds non-collateral supply on pool1; adoption must leave it untouched.
    let supply_reqs = vec![
        &f.env,
        blend::Request {
            address: f.usdc_id.clone(),
            amount: 100_000_000,
            request_type: blend::SUPPLY,
        },
    ];
    f.pool1()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.pool1_id,
                fn_name: "submit",
                args: (&f.owner, &f.owner, &f.owner, &supply_reqs).into_val(&f.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &f.usdc_id,
                    fn_name: "transfer",
                    args: (&f.owner, &f.pool1_id, 100_000_000i128).into_val(&f.env),
                    sub_invokes: &[],
                }],
            },
        }])
        .submit(&f.owner, &f.owner, &f.owner, &supply_reqs);
    let supply_shares_before = f.pool1().get_positions(&f.owner).supply.get(1).unwrap();

    let src_pos = f.pool1().get_positions(&f.owner);
    let debt_res = f.pool1().get_reserve(&f.usdc_id);
    let collat_res = f.pool1().get_reserve(&f.xlm_id);
    let exact_debt = blend::ceil_underlying(src_pos.liabilities.get(1).unwrap(), debt_res.data.d_rate);
    let expected_collat =
        blend::floor_underlying(src_pos.collateral.get(0).unwrap(), collat_res.data.b_rate);
    let buffer = 550_000i128; // ~0.1% buffer
    let debt_limit = exact_debt + buffer;

    // Mandate is still in Stopped mode — adopt_loan works in any mode.
    assert_eq!(f.mandate().state().mode, Mode::Stopped);
    adopt_with_exact_auth(&f, &f.pool1_id, &f.pool2_id, &adopter_id, debt_limit);

    // Verify adopt_loan event was published by the Mandate contract.
    let adopt_topic = soroban_sdk::xdr::ScVal::Symbol(
        soroban_sdk::xdr::ScSymbol("adopt_loan".try_into().unwrap()),
    );
    let mandate_events = f.env.events().all().filter_by_contract(&f.mandate_id);
    let has_adopt_event = mandate_events.events().iter().any(|ev| match &ev.body {
        soroban_sdk::xdr::ContractEventBody::V0(v0) => v0.topics.first() == Some(&adopt_topic),
    });
    assert!(has_adopt_event, "expected adopt_loan event");

    // Wallet has no collateral or liabilities left on pool1, while supply stays intact.
    let src_after = f.pool1().get_positions(&f.owner);
    assert!(src_after.collateral.is_empty());
    assert!(src_after.liabilities.is_empty());
    assert_eq!(src_after.supply.get(1), Some(supply_shares_before));

    // Mandate owns the loan on pool2 with matching collateral and debt == debt_limit (within 1-2 stroop rounding).
    let view = f.mandate().loan().expect("adopted loan should exist");
    assert_eq!(view.pool, f.pool2_id);
    assert_eq!(view.collateral, f.xlm_id);
    assert!((view.collateral_amount - expected_collat).abs() <= 2);
    assert!((view.debt_amount - debt_limit).abs() <= 2);

    // Adopter ends with 0 USDC and surplus stayed in the Mandate as idle USDC.
    assert_eq!(f.usdc().balance(&adopter_id), 0);
    assert_eq!(f.usdc().balance(&f.mandate_id), buffer);
}

#[test]
#[should_panic]
fn agent_cannot_call_adopt_loan() {
    let f = LendingFixture::new();
    let adopter_id = f.env.register(redline_adopter::AdopterContract, ());
    open_wallet_loan_on_pool(&f, &f.pool1_id, 8_000_000_000, 550_000_000);
    f.set_mode(&f.owner, Mode::Normal);

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.agent,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "adopt_loan",
                args: (&f.pool1_id, &f.pool2_id, &adopter_id, 600_000_000i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .adopt_loan(&f.pool1_id, &f.pool2_id, &adopter_id, &600_000_000);
}

#[test]
#[should_panic]
fn stranger_cannot_call_adopt_loan() {
    let f = LendingFixture::new();
    let adopter_id = f.env.register(redline_adopter::AdopterContract, ());
    open_wallet_loan_on_pool(&f, &f.pool1_id, 8_000_000_000, 550_000_000);

    f.mandate()
        .mock_auths(&[MockAuth {
            address: &f.stranger,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "adopt_loan",
                args: (&f.pool1_id, &f.pool2_id, &adopter_id, 600_000_000i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .adopt_loan(&f.pool1_id, &f.pool2_id, &adopter_id, &600_000_000);
}

#[test]
fn adopt_loan_all_error_paths() {
    let f = LendingFixture::new();
    let adopter_id = f.env.register(redline_adopter::AdopterContract, ());

    let try_adopt = |from_pool: &Address, to_pool: &Address, limit: i128| {
        f.mandate()
            .mock_auths(&[MockAuth {
                address: &f.owner,
                invoke: &MockAuthInvoke {
                    contract: &f.mandate_id,
                    fn_name: "adopt_loan",
                    args: (from_pool, to_pool, &adopter_id, limit).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_adopt_loan(from_pool, to_pool, &adopter_id, &limit)
    };

    // No loan on from_pool -> UnsupportedLoan
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, 600_000_000),
        Err(Ok(MandateError::UnsupportedLoan))
    );

    // Same pool -> InvalidLimits
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool1_id, 600_000_000),
        Err(Ok(MandateError::InvalidLimits))
    );

    // Non-positive debt_limit -> InvalidLimits
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, 0),
        Err(Ok(MandateError::InvalidLimits))
    );

    // Non-allowlisted to_pool -> VenueNotAllowed
    let bad_pool = Address::generate(&f.env);
    assert_eq!(
        try_adopt(&f.pool1_id, &bad_pool, 600_000_000),
        Err(Ok(MandateError::VenueNotAllowed))
    );

    // Open wallet loan on pool1
    open_wallet_loan_on_pool(&f, &f.pool1_id, 8_000_000_000, 550_000_000);
    let src_pos = f.pool1().get_positions(&f.owner);
    let exact_debt = blend::ceil_underlying(
        src_pos.liabilities.get(1).unwrap(),
        f.pool1().get_reserve(&f.usdc_id).data.d_rate,
    );

    // DebtAboveLimit when debt_limit < exact_debt
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, exact_debt - 1),
        Err(Ok(MandateError::DebtAboveLimit))
    );

    // Expired
    f.env.ledger().with_mut(|l| l.sequence_number = 1_000);
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, exact_debt + 1_000_000),
        Err(Ok(MandateError::Expired))
    );
    f.env.ledger().with_mut(|l| l.sequence_number = 100);

    // Two debts on from_pool -> UnsupportedLoan
    let mut two_liab = Map::new(&f.env);
    two_liab.set(0u32, 100_000_000i128);
    two_liab.set(1u32, 100_000_000i128);
    let mut one_collat = Map::new(&f.env);
    one_collat.set(0u32, 1_000_000_000i128);
    f.pool1().seed_position(
        &f.owner,
        &blend::Positions {
            collateral: one_collat.clone(),
            liabilities: two_liab,
            supply: Map::new(&f.env),
        },
    );
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, 600_000_000),
        Err(Ok(MandateError::UnsupportedLoan))
    );

    // Debt in non-settlement asset (XLM instead of USDC) -> UnsupportedLoan
    let mut xlm_liab = Map::new(&f.env);
    xlm_liab.set(0u32, 100_000_000i128);
    f.pool1().seed_position(
        &f.owner,
        &blend::Positions {
            collateral: one_collat,
            liabilities: xlm_liab,
            supply: Map::new(&f.env),
        },
    );
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, 600_000_000),
        Err(Ok(MandateError::UnsupportedLoan))
    );

    // Collateral == settlement token (USDC) -> UnsupportedLoan
    let mut usdc_collat = Map::new(&f.env);
    usdc_collat.set(1u32, 1_000_000_000i128);
    let mut usdc_liab = Map::new(&f.env);
    usdc_liab.set(1u32, 100_000_000i128);
    f.pool1().seed_position(
        &f.owner,
        &blend::Positions {
            collateral: usdc_collat,
            liabilities: usdc_liab,
            supply: Map::new(&f.env),
        },
    );
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, 600_000_000),
        Err(Ok(MandateError::UnsupportedLoan))
    );

    // Restore valid wallet position on pool1 and test RefinanceIncomplete when dest skips mint
    f.pool1().seed_position(&f.owner, &src_pos);
    f.pool2().set_skip_dest_mint(&true);
    let collat_shares = src_pos.collateral.get(0).unwrap();
    let collat_rate = f.pool1().get_reserve(&f.xlm_id).data.b_rate;
    let debt_limit = exact_debt + 1_000_000;
    let requests = vec![
        &f.env,
        blend::Request {
            address: f.usdc_id.clone(),
            amount: debt_limit,
            request_type: blend::REPAY,
        },
        blend::Request {
            address: f.xlm_id.clone(),
            amount: blend::withdrawal_limit(collat_shares, collat_rate),
            request_type: blend::WITHDRAW_COLLATERAL,
        },
    ];
    let res_inc = f
        .mandate()
        .mock_auths(&[MockAuth {
            address: &f.owner,
            invoke: &MockAuthInvoke {
                contract: &f.mandate_id,
                fn_name: "adopt_loan",
                args: (&f.pool1_id, &f.pool2_id, &adopter_id, debt_limit).into_val(&f.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &f.pool1_id,
                    fn_name: "submit_with_allowance",
                    args: (&f.owner, &adopter_id, &f.mandate_id, &requests).into_val(&f.env),
                    sub_invokes: &[],
                }],
            },
        }])
        .try_adopt_loan(&f.pool1_id, &f.pool2_id, &adopter_id, &debt_limit);
    assert_eq!(res_inc, Err(Ok(MandateError::RefinanceIncomplete)));
    f.pool2().set_skip_dest_mint(&false);

    // LoanExists when Mandate already has a loan
    f.open_loan(&f.pool2_id, &f.xlm_id, 1_000_000_000, 100_000_000);
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, debt_limit),
        Err(Ok(MandateError::LoanExists))
    );

    // NotActive when Killed
    f.kill();
    assert_eq!(
        try_adopt(&f.pool1_id, &f.pool2_id, debt_limit),
        Err(Ok(MandateError::NotActive))
    );
}

#[test]
fn adopted_loan_supports_close_loan_refinance_and_unwind() {
    // 1. close_loan on an adopted loan
    {
        let f = LendingFixture::new();
        let adopter_id = f.env.register(redline_adopter::AdopterContract, ());
        let owner_xlm_start = f.xlm().balance(&f.owner);
        open_wallet_loan_on_pool(&f, &f.pool1_id, 8_000_000_000, 550_000_000);
        let src_pos = f.pool1().get_positions(&f.owner);
        let exact_debt = blend::ceil_underlying(
            src_pos.liabilities.get(1).unwrap(),
            f.pool1().get_reserve(&f.usdc_id).data.d_rate,
        );
        adopt_with_exact_auth(&f, &f.pool1_id, &f.pool2_id, &adopter_id, exact_debt + 500_000);

        let adopted = f.mandate().loan().unwrap();
        let top_up = adopted.debt_amount - f.usdc().balance(&f.mandate_id) + 1_000_000;
        f.close_loan(top_up);
        assert_eq!(f.mandate().loan(), None);
        assert!(f.xlm().balance(&f.owner) >= owner_xlm_start - 4);
    }

    // 2. refinance on an adopted loan (adopt pool2 -> pool1, then refinance pool1 -> pool2)
    {
        let f = LendingFixture::new();
        let adopter_id = f.env.register(redline_adopter::AdopterContract, ());
        open_wallet_loan_on_pool(&f, &f.pool2_id, 8_000_000_000, 550_000_000);
        let src_pos = f.pool2().get_positions(&f.owner);
        let exact_debt = blend::ceil_underlying(
            src_pos.liabilities.get(1).unwrap(),
            f.pool2().get_reserve(&f.usdc_id).data.d_rate,
        );
        adopt_with_exact_auth(&f, &f.pool2_id, &f.pool1_id, &adopter_id, exact_debt + 500_000);
        assert_eq!(f.mandate().loan().unwrap().pool, f.pool1_id);

        f.set_mode(&f.owner, Mode::Normal);
        f.refinance(&f.pool2_id, &f.receiver_id);
        assert_eq!(f.mandate().loan().unwrap().pool, f.pool2_id);
        assert!(f.pool1().get_positions(&f.mandate_id).liabilities.is_empty());
    }

    // 3. unwind on an adopted loan
    {
        let f = LendingFixture::new();
        let adopter_id = f.env.register(redline_adopter::AdopterContract, ());
        let owner_xlm_start = f.xlm().balance(&f.owner);
        open_wallet_loan_on_pool(&f, &f.pool1_id, 8_000_000_000, 550_000_000);
        let src_pos = f.pool1().get_positions(&f.owner);
        let exact_debt = blend::ceil_underlying(
            src_pos.liabilities.get(1).unwrap(),
            f.pool1().get_reserve(&f.usdc_id).data.d_rate,
        );
        adopt_with_exact_auth(&f, &f.pool1_id, &f.pool2_id, &adopter_id, exact_debt + 500_000);

        // Owner deposits USDC to cover the adopted loan debt + unwind bounty, then kills.
        f.deposit(600_000_000);
        f.kill();
        let to_owner = f.unwind(&Map::new(&f.env));
        assert_eq!(f.mandate().state().lifecycle, Lifecycle::Unwound);
        assert_eq!(f.mandate().loan(), None);
        assert_eq!(f.usdc().balance(&f.stranger), 1_000_000);
        assert!(to_owner > 0);
        assert!(f.xlm().balance(&f.owner) >= owner_xlm_start - 4);
    }
}
