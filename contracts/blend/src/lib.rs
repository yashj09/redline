#![no_std]

use soroban_sdk::{contractclient, contracttype, Address, Env, Map, Symbol, TryFromVal, Val, Vec};

pub const SUPPLY: u32 = 0;
pub const WITHDRAW: u32 = 1;
pub const SUPPLY_COLLATERAL: u32 = 2;
pub const WITHDRAW_COLLATERAL: u32 = 3;
pub const BORROW: u32 = 4;
pub const REPAY: u32 = 5;

pub const RATE_SCALE: i128 = 1_000_000_000_000;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Request {
    pub address: Address,
    pub amount: i128,
    pub request_type: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FlashLoan {
    pub amount: i128,
    pub asset: Address,
    pub contract: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Positions {
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Reserve {
    pub asset: Address,
    pub config: Map<Symbol, Val>,
    pub data: ReserveData,
    pub scalar: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ReserveData {
    pub b_rate: i128,
    pub b_supply: i128,
    pub backstop_credit: i128,
    pub d_rate: i128,
    pub d_supply: i128,
    pub ir_mod: i128,
    pub last_time: u64,
}

#[allow(dead_code)]
#[contractclient(name = "PoolClient")]
pub trait Pool {
    fn get_positions(env: Env, address: Address) -> Positions;
    fn get_reserve_list(env: Env) -> Vec<Address>;
    fn get_reserve(env: Env, asset: Address) -> Reserve;
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions;
    fn submit_with_allowance(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions;
    fn flash_loan(
        env: Env,
        from: Address,
        flash_loan: FlashLoan,
        requests: Vec<Request>,
    ) -> Positions;
}

pub fn reserve_index(env: &Env, reserve: &Reserve) -> u32 {
    let val = reserve
        .config
        .get(Symbol::new(env, "index"))
        .expect("reserve config missing index");
    u32::try_from_val(env, &val).expect("reserve index is not u32")
}

pub fn floor_underlying(shares: i128, rate: i128) -> i128 {
    if shares <= 0 {
        return 0;
    }
    shares
        .checked_mul(rate)
        .expect("blend underlying overflow")
        / RATE_SCALE
}

pub fn ceil_underlying(shares: i128, rate: i128) -> i128 {
    if shares <= 0 {
        return 0;
    }
    let prod = shares
        .checked_mul(rate)
        .expect("blend liability overflow");
    prod.checked_add(RATE_SCALE - 1)
        .expect("blend liability ceil overflow")
        / RATE_SCALE
}

// Matches Portage's upper-bound withdrawal limit so Blend caps cleanly at the exact share balance
// without overflowing amount * RATE_SCALE inside Blend.
pub fn withdrawal_limit(shares: i128, rate: i128) -> i128 {
    if shares <= 0 {
        return 0;
    }
    let limit = shares
        .checked_mul(rate / RATE_SCALE + 1)
        .expect("blend withdrawal limit overflow");
    limit
        .checked_mul(RATE_SCALE)
        .expect("blend withdrawal scale overflow");
    limit
}
