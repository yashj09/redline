#![no_std]

mod blend;
#[cfg(test)]
mod test;

use blend::{PoolClient, Request, REPAY, WITHDRAW_COLLATERAL};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, symbol_short, token, vec, Address, Env,
    Symbol, Vec,
};

const SOURCE: Symbol = symbol_short!("source");
const RATE_SCALE: i128 = 1_000_000_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NoPosition = 1,
    MultipleDebtAssets = 2,
    UnexpectedDebtAsset = 3,
    IncompleteMigration = 4,
    InvalidLoan = 5,
    AmountOverflow = 6,
}

#[contractevent]
pub struct Migrated {
    #[topic]
    pub user: Address,
    #[topic]
    pub source_pool: Address,
    pub debt_asset: Address,
    pub repaid: i128,
    pub collateral: Vec<(Address, i128)>,
}

// The signed nested call must survive interest accrual between simulation and inclusion.
// Blend caps this whole-rate upper bound at the actual balance.
fn withdrawal_limit(shares: i128, rate: i128) -> Result<i128, Error> {
    let limit = shares
        .checked_mul(rate / RATE_SCALE + 1)
        .ok_or(Error::AmountOverflow)?;
    limit.checked_mul(RATE_SCALE).ok_or(Error::AmountOverflow)?;
    Ok(limit)
}

#[contract]
pub struct Portage;

#[contractimpl]
impl Portage {
    pub fn __constructor(env: Env, source_pool: Address) {
        env.storage().instance().set(&SOURCE, &source_pool);
    }

    pub fn exec_op(
        env: Env,
        caller: Address,
        token: Address,
        amount: i128,
        fee: i128,
    ) -> Result<(), Error> {
        caller.require_auth();
        if amount <= 0 || fee != 0 {
            return Err(Error::InvalidLoan);
        }
        let source: Address = env.storage().instance().get(&SOURCE).unwrap();
        let pool = PoolClient::new(&env, &source);
        let positions = pool.get_positions(&caller);
        let assets = pool.get_reserve_list();
        match positions.liabilities.len() {
            0 => return Err(Error::NoPosition),
            1 => (),
            _ => return Err(Error::MultipleDebtAssets),
        }
        let index = positions.liabilities.keys().first().unwrap();
        if assets.get(index).as_ref() != Some(&token) {
            return Err(Error::UnexpectedDebtAsset);
        }

        let mut requests = vec![
            &env,
            Request {
                address: token.clone(),
                amount,
                request_type: REPAY,
            },
        ];
        let mut collateral = Vec::new(&env);
        for (index, shares) in positions.collateral.iter() {
            let address = assets.get(index).ok_or(Error::NoPosition)?;
            let rate = pool.get_reserve(&address).data.b_rate;
            let full = shares.checked_mul(rate).ok_or(Error::AmountOverflow)? / RATE_SCALE;
            collateral.push_back((address.clone(), full));
            requests.push_back(Request {
                address,
                amount: withdrawal_limit(shares, rate)?,
                request_type: WITHDRAW_COLLATERAL,
            });
        }

        let receiver = env.current_contract_address();
        let debt = token::Client::new(&env, &token);
        let initial = debt.balance(&receiver);
        if initial < amount {
            return Err(Error::InvalidLoan);
        }
        debt.approve(&receiver, &source, &amount, &(env.ledger().sequence() + 1));
        let remaining = pool.submit_with_allowance(&caller, &receiver, &caller, &requests);
        if !remaining.liabilities.is_empty() || !remaining.collateral.is_empty() {
            return Err(Error::IncompleteMigration);
        }

        // Blend nets the refund against transfer_from, leaving the surplus on the receiver.
        let surplus = debt.balance(&receiver);
        if surplus > 0 {
            debt.transfer(&receiver, &caller, &surplus);
        }
        Migrated {
            user: caller,
            source_pool: source,
            debt_asset: token,
            repaid: initial - surplus,
            collateral,
        }
        .publish(&env);
        Ok(())
    }
}
