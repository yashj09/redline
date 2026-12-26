use soroban_sdk::{contractclient, contracttype, Address, Env, Map, Symbol, Val, Vec};

pub const REPAY: u32 = 5;
pub const WITHDRAW_COLLATERAL: u32 = 3;

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Request {
    pub address: Address,
    pub amount: i128,
    pub request_type: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct Positions {
    pub supply: Map<u32, i128>,
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
}

#[contracttype]
#[derive(Clone)]
pub struct Reserve {
    pub asset: Address,
    pub scalar: i128,
    pub config: Map<Symbol, Val>,
    pub data: ReserveData,
}

#[contracttype]
#[derive(Clone)]
pub struct ReserveData {
    pub b_rate: i128,
    pub d_rate: i128,
    pub b_supply: i128,
    pub d_supply: i128,
    pub ir_mod: i128,
    pub last_time: u64,
    pub backstop_credit: i128,
}

#[allow(dead_code)]
#[contractclient(name = "PoolClient")]
pub trait Pool {
    fn get_positions(env: Env, address: Address) -> Positions;
    fn get_reserve_list(env: Env) -> Vec<Address>;
    fn get_reserve(env: Env, asset: Address) -> Reserve;
    fn submit_with_allowance(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions;
}
