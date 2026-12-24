#![no_std]

use redline_blend as blend;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, vec, Address, Env, Map, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AdopterError {
    InvalidLoan = 1,
    NoAdoption = 2,
    UnsupportedLoan = 3,
    IncompleteAdoption = 4,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
struct Adoption {
    wallet: Address,
    source_pool: Address,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Adoption(Address),
}

fn single_positive_entry(map: &Map<u32, i128>) -> Result<(u32, i128), AdopterError> {
    let mut found: Option<(u32, i128)> = None;
    for (idx, shares) in map.iter() {
        if shares > 0 {
            if found.is_some() {
                return Err(AdopterError::UnsupportedLoan);
            }
            found = Some((idx, shares));
        }
    }
    found.ok_or(AdopterError::UnsupportedLoan)
}

fn has_positive_entries(map: &Map<u32, i128>) -> bool {
    for shares in map.values().iter() {
        if shares > 0 {
            return true;
        }
    }
    false
}

#[contract]
pub struct AdopterContract;

#[contractimpl]
impl AdopterContract {
    pub fn begin(env: Env, mandate: Address, wallet: Address, source_pool: Address) {
        mandate.require_auth();
        env.storage().temporary().set(
            &DataKey::Adoption(mandate),
            &Adoption {
                wallet,
                source_pool,
            },
        );
    }

    pub fn exec_op(
        env: Env,
        caller: Address,
        token: Address,
        amount: i128,
        fee: i128,
    ) -> Result<(), AdopterError> {
        caller.require_auth();
        if amount <= 0 || fee != 0 {
            return Err(AdopterError::InvalidLoan);
        }

        let key = DataKey::Adoption(caller.clone());
        let adoption: Adoption = env
            .storage()
            .temporary()
            .get(&key)
            .ok_or(AdopterError::NoAdoption)?;
        env.storage().temporary().remove(&key);

        let pool = blend::PoolClient::new(&env, &adoption.source_pool);
        let positions = pool.get_positions(&adoption.wallet);
        let assets = pool.get_reserve_list();

        let (debt_idx, _) = single_positive_entry(&positions.liabilities)?;
        let debt_asset = assets.get(debt_idx).ok_or(AdopterError::UnsupportedLoan)?;
        if debt_asset != token {
            return Err(AdopterError::UnsupportedLoan);
        }

        let (collat_idx, collat_shares) = single_positive_entry(&positions.collateral)?;
        let collat_asset = assets.get(collat_idx).ok_or(AdopterError::UnsupportedLoan)?;
        if collat_asset == token {
            return Err(AdopterError::UnsupportedLoan);
        }

        let receiver = env.current_contract_address();
        let debt_token = token::Client::new(&env, &token);
        if debt_token.balance(&receiver) < amount {
            return Err(AdopterError::InvalidLoan);
        }

        let collat_rate = pool.get_reserve(&collat_asset).data.b_rate;
        let withdraw_limit = blend::withdrawal_limit(collat_shares, collat_rate);

        let requests: Vec<blend::Request> = vec![
            &env,
            blend::Request {
                address: token.clone(),
                amount,
                request_type: blend::REPAY,
            },
            blend::Request {
                address: collat_asset,
                amount: withdraw_limit,
                request_type: blend::WITHDRAW_COLLATERAL,
            },
        ];

        debt_token.approve(
            &receiver,
            &adoption.source_pool,
            &amount,
            &env.ledger().sequence(),
        );

        let remaining =
            pool.submit_with_allowance(&adoption.wallet, &receiver, &caller, &requests);
        if has_positive_entries(&remaining.liabilities)
            || has_positive_entries(&remaining.collateral)
        {
            return Err(AdopterError::IncompleteAdoption);
        }

        // Over-repayment is refunded by Blend netting transfer_from, leaving the buffer on this contract.
        let surplus = debt_token.balance(&receiver);
        if surplus > 0 {
            debt_token.transfer(&receiver, &caller, &surplus);
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests;
