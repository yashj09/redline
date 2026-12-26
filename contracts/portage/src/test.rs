use super::*;
use blend::{Positions, Reserve, ReserveData};
use soroban_sdk::{
    events::Event as _,
    map,
    testutils::{Address as _, AuthorizedFunction, Events as _},
    IntoVal, Map,
};

const POSITIONS: Symbol = symbol_short!("positions");
const ASSETS: Symbol = symbol_short!("assets");
const REQUESTS: Symbol = symbol_short!("requests");

#[contract]
struct MockPool;

#[contractimpl]
impl MockPool {
    pub fn get_positions(env: Env, _address: Address) -> Positions {
        env.storage().instance().get(&POSITIONS).unwrap()
    }

    pub fn get_reserve_list(env: Env) -> Vec<Address> {
        env.storage().instance().get(&ASSETS).unwrap()
    }

    pub fn get_reserve(env: Env, asset: Address) -> Reserve {
        let index = Self::get_reserve_list(env.clone())
            .first_index_of(asset.clone())
            .unwrap();
        Reserve {
            asset,
            scalar: 10_000_000,
            config: Map::new(&env),
            data: ReserveData {
                b_rate: if index == 0 {
                    RATE_SCALE * 3 / 2
                } else {
                    RATE_SCALE * 2
                },
                d_rate: RATE_SCALE,
                b_supply: 200,
                d_supply: 100,
                ir_mod: 10_000_000,
                last_time: 0,
                backstop_credit: 0,
            },
        }
    }

    pub fn submit_with_allowance(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        from.require_auth();
        spender.require_auth();
        assert_eq!(from, to);
        env.storage().instance().set(&REQUESTS, &requests);
        let pool = env.current_contract_address();
        let repayment = requests.first().unwrap();
        let paid = repayment.amount.min(100);
        token::Client::new(&env, &repayment.address).transfer_from(&pool, &spender, &pool, &paid);
        Positions {
            supply: Map::new(&env),
            collateral: Map::new(&env),
            liabilities: if paid == 100 {
                Map::new(&env)
            } else {
                map![&env, (1, 100 - paid)]
            },
        }
    }
}

struct Case {
    env: Env,
    user: Address,
    pool: Address,
    receiver: Address,
    assets: Vec<Address>,
    debt: Address,
}

impl Case {
    fn new(env: &Env, collateral: Map<u32, i128>, liabilities: Map<u32, i128>) -> Self {
        env.mock_all_auths();
        let user = Address::generate(env);
        let pool = env.register(MockPool, ());
        let receiver = env.register(Portage, (&pool,));
        let debt = env
            .register_stellar_asset_contract_v2(Address::generate(env))
            .address();
        let assets = vec![
            env,
            Address::generate(env),
            debt.clone(),
            Address::generate(env),
        ];
        env.as_contract(&pool, || {
            env.storage().instance().set(
                &POSITIONS,
                &Positions {
                    collateral,
                    liabilities,
                    supply: Map::new(env),
                },
            );
            env.storage().instance().set(&ASSETS, &assets);
        });
        token::StellarAssetClient::new(env, &debt).mint(&receiver, &107);
        Self {
            env: env.clone(),
            user,
            pool,
            receiver,
            assets,
            debt,
        }
    }

    fn client(&self) -> PortageClient<'_> {
        PortageClient::new(&self.env, &self.receiver)
    }

    fn check(&self, withdrawals: &[(u32, i128, i128)]) {
        let env = &self.env;
        let mut expected = vec![
            env,
            Request {
                request_type: 5,
                address: self.debt.clone(),
                amount: 107,
            },
        ];
        let mut collateral = Vec::new(env);
        for &(index, amount, actual) in withdrawals {
            collateral.push_back((self.assets.get(index).unwrap(), actual));
            expected.push_back(Request {
                request_type: 3,
                address: self.assets.get(index).unwrap(),
                amount,
            });
        }
        self.client().exec_op(&self.user, &self.debt, &107, &0);
        let event = Migrated {
            user: self.user.clone(),
            source_pool: self.pool.clone(),
            debt_asset: self.debt.clone(),
            repaid: 100,
            collateral,
        };
        assert_eq!(
            env.events()
                .all()
                .filter_by_contract(&self.receiver)
                .events(),
            &[event.to_xdr(env, &self.receiver)]
        );
        let auths = env.auths();
        assert_eq!(auths.len(), 1);
        let (signer, root) = &auths[0];
        assert_eq!(signer, &self.user);
        assert_eq!(
            root.function,
            AuthorizedFunction::Contract((
                self.receiver.clone(),
                symbol_short!("exec_op"),
                (&self.user, &self.debt, 107_i128, 0_i128).into_val(env),
            ))
        );
        assert_eq!(root.sub_invocations.len(), 1);
        assert_eq!(
            root.sub_invocations[0].function,
            AuthorizedFunction::Contract((
                self.pool.clone(),
                Symbol::new(env, "submit_with_allowance"),
                (&self.user, &self.receiver, &self.user, &expected).into_val(env),
            ))
        );
        let recorded: Vec<Request> = env.as_contract(&self.pool, || {
            env.storage().instance().get(&REQUESTS).unwrap()
        });
        assert_eq!(recorded, expected);
        let asset = token::Client::new(env, &self.debt);
        assert_eq!(asset.balance(&self.user), 7);
        assert_eq!(asset.balance(&self.pool), 100);
        assert_eq!(asset.balance(&self.receiver), 0);
    }
}

#[test]
fn one_collateral() {
    let e = Env::default();
    Case::new(&e, map![&e, (0, 13)], map![&e, (1, 100)]).check(&[(0, 26, 19)]);
}

#[test]
fn two_collaterals() {
    let e = Env::default();
    Case::new(&e, map![&e, (2, 4), (0, 13)], map![&e, (1, 100)]).check(&[(0, 26, 19), (2, 12, 8)]);
}

#[test]
fn multiple_debts() {
    let e = Env::default();
    let c = Case::new(&e, map![&e, (0, 13)], map![&e, (1, 100), (2, 3)]);
    assert_eq!(
        c.client().try_exec_op(&c.user, &c.debt, &107, &0),
        Err(Ok(Error::MultipleDebtAssets))
    );
}

#[test]
fn wrong_asset() {
    let e = Env::default();
    let c = Case::new(&e, map![&e, (0, 13)], map![&e, (2, 100)]);
    assert_eq!(
        c.client().try_exec_op(&c.user, &c.debt, &107, &0),
        Err(Ok(Error::UnexpectedDebtAsset))
    );
}

#[test]
fn no_debt() {
    let e = Env::default();
    let c = Case::new(&e, map![&e, (0, 13)], Map::new(&e));
    assert_eq!(
        c.client().try_exec_op(&c.user, &c.debt, &107, &0),
        Err(Ok(Error::NoPosition))
    );
}

#[test]
fn partial_repayment_rolls_back() {
    let e = Env::default();
    let c = Case::new(&e, map![&e, (0, 13)], map![&e, (1, 100)]);
    assert_eq!(
        c.client().try_exec_op(&c.user, &c.debt, &99, &0),
        Err(Ok(Error::IncompleteMigration))
    );
    assert_eq!(token::Client::new(&e, &c.debt).balance(&c.receiver), 107);
}

#[test]
fn signed_limit_survives_accrual() {
    let shares = 5_956_796_544;
    let simulated = withdrawal_limit(shares, 3_357_527_989_824).unwrap();
    assert_eq!(simulated, 4 * shares);
    assert_eq!(withdrawal_limit(shares, 3_357_530_000_000), Ok(simulated));
    assert_eq!(
        withdrawal_limit(i128::MAX / RATE_SCALE, RATE_SCALE),
        Err(Error::AmountOverflow)
    );
}
