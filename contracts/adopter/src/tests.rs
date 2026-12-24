use super::*;
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token, vec, Address, Env, IntoVal, Map, Symbol, Val, Vec,
};

#[contracttype]
#[derive(Clone)]
enum MockPoolKey {
    Assets,
    BRate(Address),
    DRate(Address),
    Positions(Address),
    LeaveResidualDebt,
}

#[contract]
struct MockSourcePool;

#[contractimpl]
impl MockSourcePool {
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
        env.storage()
            .instance()
            .set(&MockPoolKey::LeaveResidualDebt, &false);
    }

    pub fn set_leave_residual_debt(env: Env, leave: bool) {
        env.storage()
            .instance()
            .set(&MockPoolKey::LeaveResidualDebt, &leave);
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

    pub fn seed_position(env: Env, user: Address, pos: blend::Positions) {
        env.storage()
            .persistent()
            .set(&MockPoolKey::Positions(user), &pos);
    }

    pub fn submit_with_allowance(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<blend::Request>,
    ) -> blend::Positions {
        from.require_auth();
        spender.require_auth();

        let pool_addr = env.current_contract_address();
        let assets = Self::get_reserve_list(env.clone());
        let mut pos = Self::get_positions(env.clone(), from.clone());
        let leave_residual: bool = env
            .storage()
            .instance()
            .get(&MockPoolKey::LeaveResidualDebt)
            .unwrap_or(false);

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
            let tok = token::Client::new(&env, &req.address);

            match req.request_type {
                blend::REPAY => {
                    let cur = pos.liabilities.get(idx).unwrap_or(0);
                    let exact_debt = blend::ceil_underlying(cur, d_rate);
                    let actual_in = req.amount.min(exact_debt);
                    if actual_in > 0 {
                        tok.transfer_from(&pool_addr, &spender, &pool_addr, &actual_in);
                    }
                    if leave_residual {
                        pos.liabilities.set(idx, 1);
                    } else if actual_in >= exact_debt {
                        pos.liabilities.remove(idx);
                    } else {
                        let burn = actual_in * blend::RATE_SCALE / d_rate;
                        pos.liabilities.set(idx, cur - burn);
                    }
                }
                blend::WITHDRAW_COLLATERAL => {
                    let cur = pos.collateral.get(idx).unwrap_or(0);
                    let max_out = blend::floor_underlying(cur, b_rate);
                    let actual_out = req.amount.min(max_out);
                    if actual_out >= max_out {
                        pos.collateral.remove(idx);
                    } else {
                        let burn = (actual_out * blend::RATE_SCALE + b_rate - 1) / b_rate;
                        pos.collateral.set(idx, cur - burn);
                    }
                    if actual_out > 0 {
                        tok.transfer(&pool_addr, &to, &actual_out);
                    }
                }
                _ => panic!("unexpected request type in mock"),
            }
        }

        env.storage()
            .persistent()
            .set(&MockPoolKey::Positions(from), &pos);
        pos
    }
}

struct Fixture {
    env: Env,
    admin: Address,
    mandate: Address,
    wallet: Address,
    usdc_id: Address,
    xlm_id: Address,
    eurc_id: Address,
    pool_id: Address,
    adopter_id: Address,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|l| {
            l.sequence_number = 200;
            l.timestamp = 1_797_700_000;
        });

        let admin = Address::generate(&env);
        let mandate = Address::generate(&env);
        let wallet = Address::generate(&env);

        let usdc_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let xlm_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let eurc_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();

        let assets = vec![&env, xlm_id.clone(), usdc_id.clone(), eurc_id.clone()];
        let pool_id = env.register(
            MockSourcePool,
            (&assets, 1_100_000_000_000i128, 1_200_000_000_000i128),
        );
        let adopter_id = env.register(AdopterContract, ());

        let f = Self {
            env,
            admin,
            mandate,
            wallet,
            usdc_id,
            xlm_id,
            eurc_id,
            pool_id,
            adopter_id,
        };
        f.mint(&f.xlm_id, &f.pool_id, 50_000_000_000);
        f.mint(&f.usdc_id, &f.pool_id, 50_000_000_000);
        f.mint(&f.eurc_id, &f.pool_id, 50_000_000_000);
        f
    }

    fn mint(&self, token_id: &Address, to: &Address, amount: i128) {
        token::StellarAssetClient::new(&self.env, token_id)
            .mock_auths(&[MockAuth {
                address: &self.admin,
                invoke: &MockAuthInvoke {
                    contract: token_id,
                    fn_name: "mint",
                    args: (to, amount).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .mint(to, &amount);
    }

    fn adopter(&self) -> AdopterContractClient<'_> {
        AdopterContractClient::new(&self.env, &self.adopter_id)
    }

    fn pool(&self) -> MockSourcePoolClient<'_> {
        MockSourcePoolClient::new(&self.env, &self.pool_id)
    }

    fn usdc(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.usdc_id)
    }

    fn xlm(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.xlm_id)
    }

    fn seed_standard_loan(&self, include_supply: bool) -> (i128, i128) {
        // XLM index 0: 1000 shares @ b_rate 1.1 -> 1100 stroops? Let's use realistic 7dp:
        // 800 XLM collateral -> shares = 8_000_000_000 * 1e12 / 1.1e12 = 7_272_727_272
        let collat_shares: i128 = 7_272_727_273;
        // 50 USDC debt -> shares = 500_000_000 * 1e12 / 1.2e12 = 416_666_667
        let debt_shares: i128 = 416_666_667;
        let mut collateral = Map::new(&self.env);
        collateral.set(0u32, collat_shares);
        let mut liabilities = Map::new(&self.env);
        liabilities.set(1u32, debt_shares);
        let mut supply = Map::new(&self.env);
        if include_supply {
            supply.set(1u32, 100_000_000i128);
        }
        self.pool().seed_position(
            &self.wallet,
            &blend::Positions {
                collateral,
                liabilities,
                supply,
            },
        );
        (
            blend::floor_underlying(collat_shares, 1_100_000_000_000),
            blend::ceil_underlying(debt_shares, 1_200_000_000_000),
        )
    }

    fn begin(&self) {
        self.adopter()
            .mock_auths(&[MockAuth {
                address: &self.mandate,
                invoke: &MockAuthInvoke {
                    contract: &self.adopter_id,
                    fn_name: "begin",
                    args: (&self.mandate, &self.wallet, &self.pool_id).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .begin(&self.mandate, &self.wallet, &self.pool_id);
    }
}

#[test]
fn happy_path_exact_auth_sweeps_surplus_and_leaves_supply_untouched() {
    let f = Fixture::new();
    let (expected_collat, exact_debt) = f.seed_standard_loan(true);
    let buffer = 500_000i128; // 0.05 USDC buffer
    let debt_limit = exact_debt + buffer;

    // Flash loan funds land on the adopter before exec_op runs.
    f.mint(&f.usdc_id, &f.adopter_id, debt_limit);
    f.begin();

    let collat_shares = f.pool().get_positions(&f.wallet).collateral.get(0).unwrap();
    let requests = vec![
        &f.env,
        blend::Request {
            address: f.usdc_id.clone(),
            amount: debt_limit,
            request_type: blend::REPAY,
        },
        blend::Request {
            address: f.xlm_id.clone(),
            amount: blend::withdrawal_limit(collat_shares, 1_100_000_000_000),
            request_type: blend::WITHDRAW_COLLATERAL,
        },
    ];

    f.adopter()
        .mock_auths(&[
            MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, debt_limit, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
            MockAuth {
                address: &f.wallet,
                invoke: &MockAuthInvoke {
                    contract: &f.pool_id,
                    fn_name: "submit_with_allowance",
                    args: (&f.wallet, &f.adopter_id, &f.mandate, &requests).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
        ])
        .exec_op(&f.mandate, &f.usdc_id, &debt_limit, &0);

    // Adopter ends with 0 USDC, surplus swept to Mandate, collateral sent to Mandate.
    assert_eq!(f.usdc().balance(&f.adopter_id), 0);
    assert_eq!(f.usdc().balance(&f.mandate), buffer);
    assert_eq!(f.xlm().balance(&f.mandate), expected_collat);

    // Wallet has no collateral or liabilities left, while non-collateral supply remains untouched.
    let remaining = f.pool().get_positions(&f.wallet);
    assert!(remaining.collateral.is_empty());
    assert!(remaining.liabilities.is_empty());
    assert_eq!(remaining.supply.get(1), Some(100_000_000));
}

#[test]
fn exec_op_without_begin_fails_with_no_adoption() {
    let f = Fixture::new();
    let (_collat, exact_debt) = f.seed_standard_loan(false);
    f.mint(&f.usdc_id, &f.adopter_id, exact_debt);

    let res = f
        .adopter()
        .mock_auths(&[MockAuth {
            address: &f.mandate,
            invoke: &MockAuthInvoke {
                contract: &f.adopter_id,
                fn_name: "exec_op",
                args: (&f.mandate, &f.usdc_id, exact_debt, 0i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_exec_op(&f.mandate, &f.usdc_id, &exact_debt, &0);

    assert_eq!(res, Err(Ok(AdopterError::NoAdoption)));
}

#[test]
#[should_panic]
fn begin_without_mandate_auth_is_rejected() {
    let f = Fixture::new();
    let stranger = Address::generate(&f.env);
    f.adopter()
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &f.adopter_id,
                fn_name: "begin",
                args: (&f.mandate, &f.wallet, &f.pool_id).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .begin(&f.mandate, &f.wallet, &f.pool_id);
}

#[test]
fn adoption_is_consumed_so_second_exec_op_fails_with_no_adoption() {
    let f = Fixture::new();
    let (_collat, exact_debt) = f.seed_standard_loan(false);
    let collat_shares = f.pool().get_positions(&f.wallet).collateral.get(0).unwrap();
    f.mint(&f.usdc_id, &f.adopter_id, exact_debt);
    f.begin();

    let requests = vec![
        &f.env,
        blend::Request {
            address: f.usdc_id.clone(),
            amount: exact_debt,
            request_type: blend::REPAY,
        },
        blend::Request {
            address: f.xlm_id.clone(),
            amount: blend::withdrawal_limit(collat_shares, 1_100_000_000_000),
            request_type: blend::WITHDRAW_COLLATERAL,
        },
    ];
    f.adopter()
        .mock_auths(&[
            MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, exact_debt, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
            MockAuth {
                address: &f.wallet,
                invoke: &MockAuthInvoke {
                    contract: &f.pool_id,
                    fn_name: "submit_with_allowance",
                    args: (&f.wallet, &f.adopter_id, &f.mandate, &requests).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
        ])
        .exec_op(&f.mandate, &f.usdc_id, &exact_debt, &0);

    // Re-seed wallet and try a second exec_op without another begin -> NoAdoption.
    f.seed_standard_loan(false);
    f.mint(&f.usdc_id, &f.adopter_id, exact_debt);
    let second = f
        .adopter()
        .mock_auths(&[MockAuth {
            address: &f.mandate,
            invoke: &MockAuthInvoke {
                contract: &f.adopter_id,
                fn_name: "exec_op",
                args: (&f.mandate, &f.usdc_id, exact_debt, 0i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_exec_op(&f.mandate, &f.usdc_id, &exact_debt, &0);
    assert_eq!(second, Err(Ok(AdopterError::NoAdoption)));
}

#[test]
fn unsupported_loan_shapes_are_rejected() {
    // Case 1: two debts
    {
        let f = Fixture::new();
        let mut collateral = Map::new(&f.env);
        collateral.set(0u32, 1_000_000_000i128);
        let mut liabilities = Map::new(&f.env);
        liabilities.set(1u32, 100_000_000i128);
        liabilities.set(2u32, 50_000_000i128);
        f.pool().seed_position(
            &f.wallet,
            &blend::Positions {
                collateral,
                liabilities,
                supply: Map::new(&f.env),
            },
        );
        f.mint(&f.usdc_id, &f.adopter_id, 500_000_000);
        f.begin();
        let res = f
            .adopter()
            .mock_auths(&[MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, 500_000_000i128, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_exec_op(&f.mandate, &f.usdc_id, &500_000_000, &0);
        assert_eq!(res, Err(Ok(AdopterError::UnsupportedLoan)));
    }

    // Case 2: two collaterals
    {
        let f = Fixture::new();
        let mut collateral = Map::new(&f.env);
        collateral.set(0u32, 1_000_000_000i128);
        collateral.set(2u32, 500_000_000i128);
        let mut liabilities = Map::new(&f.env);
        liabilities.set(1u32, 100_000_000i128);
        f.pool().seed_position(
            &f.wallet,
            &blend::Positions {
                collateral,
                liabilities,
                supply: Map::new(&f.env),
            },
        );
        f.mint(&f.usdc_id, &f.adopter_id, 500_000_000);
        f.begin();
        let res = f
            .adopter()
            .mock_auths(&[MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, 500_000_000i128, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_exec_op(&f.mandate, &f.usdc_id, &500_000_000, &0);
        assert_eq!(res, Err(Ok(AdopterError::UnsupportedLoan)));
    }

    // Case 3: debt in another asset (EURC instead of USDC)
    {
        let f = Fixture::new();
        let mut collateral = Map::new(&f.env);
        collateral.set(0u32, 1_000_000_000i128);
        let mut liabilities = Map::new(&f.env);
        liabilities.set(2u32, 100_000_000i128);
        f.pool().seed_position(
            &f.wallet,
            &blend::Positions {
                collateral,
                liabilities,
                supply: Map::new(&f.env),
            },
        );
        f.mint(&f.usdc_id, &f.adopter_id, 500_000_000);
        f.begin();
        let res = f
            .adopter()
            .mock_auths(&[MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, 500_000_000i128, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_exec_op(&f.mandate, &f.usdc_id, &500_000_000, &0);
        assert_eq!(res, Err(Ok(AdopterError::UnsupportedLoan)));
    }

    // Case 4: collateral same as debt token
    {
        let f = Fixture::new();
        let mut collateral = Map::new(&f.env);
        collateral.set(1u32, 1_000_000_000i128);
        let mut liabilities = Map::new(&f.env);
        liabilities.set(1u32, 100_000_000i128);
        f.pool().seed_position(
            &f.wallet,
            &blend::Positions {
                collateral,
                liabilities,
                supply: Map::new(&f.env),
            },
        );
        f.mint(&f.usdc_id, &f.adopter_id, 500_000_000);
        f.begin();
        let res = f
            .adopter()
            .mock_auths(&[MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, 500_000_000i128, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_exec_op(&f.mandate, &f.usdc_id, &500_000_000, &0);
        assert_eq!(res, Err(Ok(AdopterError::UnsupportedLoan)));
    }
}

#[test]
fn invalid_loan_args_and_incomplete_adoption_errors() {
    let f = Fixture::new();
    let (_collat, exact_debt) = f.seed_standard_loan(false);
    let collat_shares = f.pool().get_positions(&f.wallet).collateral.get(0).unwrap();

    // amount <= 0 -> InvalidLoan
    f.begin();
    let res_zero = f
        .adopter()
        .mock_auths(&[MockAuth {
            address: &f.mandate,
            invoke: &MockAuthInvoke {
                contract: &f.adopter_id,
                fn_name: "exec_op",
                args: (&f.mandate, &f.usdc_id, 0i128, 0i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_exec_op(&f.mandate, &f.usdc_id, &0, &0);
    assert_eq!(res_zero, Err(Ok(AdopterError::InvalidLoan)));

    // fee != 0 -> InvalidLoan
    let res_fee = f
        .adopter()
        .mock_auths(&[MockAuth {
            address: &f.mandate,
            invoke: &MockAuthInvoke {
                contract: &f.adopter_id,
                fn_name: "exec_op",
                args: (&f.mandate, &f.usdc_id, exact_debt, 1i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_exec_op(&f.mandate, &f.usdc_id, &exact_debt, &1);
    assert_eq!(res_fee, Err(Ok(AdopterError::InvalidLoan)));

    // Insufficient balance on adopter -> InvalidLoan
    let res_bal = f
        .adopter()
        .mock_auths(&[MockAuth {
            address: &f.mandate,
            invoke: &MockAuthInvoke {
                contract: &f.adopter_id,
                fn_name: "exec_op",
                args: (&f.mandate, &f.usdc_id, exact_debt, 0i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_exec_op(&f.mandate, &f.usdc_id, &exact_debt, &0);
    assert_eq!(res_bal, Err(Ok(AdopterError::InvalidLoan)));

    // Residual debt left by pool -> IncompleteAdoption
    f.pool().set_leave_residual_debt(&true);
    f.mint(&f.usdc_id, &f.adopter_id, exact_debt);
    f.begin();
    let requests = vec![
        &f.env,
        blend::Request {
            address: f.usdc_id.clone(),
            amount: exact_debt,
            request_type: blend::REPAY,
        },
        blend::Request {
            address: f.xlm_id.clone(),
            amount: blend::withdrawal_limit(collat_shares, 1_100_000_000_000),
            request_type: blend::WITHDRAW_COLLATERAL,
        },
    ];
    let res_inc = f
        .adopter()
        .mock_auths(&[
            MockAuth {
                address: &f.mandate,
                invoke: &MockAuthInvoke {
                    contract: &f.adopter_id,
                    fn_name: "exec_op",
                    args: (&f.mandate, &f.usdc_id, exact_debt, 0i128).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
            MockAuth {
                address: &f.wallet,
                invoke: &MockAuthInvoke {
                    contract: &f.pool_id,
                    fn_name: "submit_with_allowance",
                    args: (&f.wallet, &f.adopter_id, &f.mandate, &requests).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
        ])
        .try_exec_op(&f.mandate, &f.usdc_id, &exact_debt, &0);
    assert_eq!(res_inc, Err(Ok(AdopterError::IncompleteAdoption)));
}
