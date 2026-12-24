#![no_std]

use redline_blend as blend;

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, token, vec,
    Address, Bytes, Env, IntoVal, Map, Symbol, TryFromVal, Val, Vec,
};

const ORDER_KIND_MARKET_INCREASE: u32 = 0;
const ORDER_KIND_MARKET_DECREASE: u32 = 3;
const ORDER_EXPIRATION_BUFFER: u32 = 300;
const LEVERAGE_BPS_DENOM: i128 = 10_000;
const ZENEX_POSITION_NOT_FOUND: u32 = 720;

const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_EXTEND_TO: u32 = 259_200;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Mode {
    Normal = 0,
    ReduceOnly = 1,
    Paused = 2,
    Stopped = 3,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lifecycle {
    Active,
    Killed,
    Unwound,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnwindReason {
    Killed,
    Expired,
    HeartbeatLapsed,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Venue {
    Perp(Address),
    Lending(Address),
    Refinancer(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoanRecord {
    pub pool: Address,
    pub collateral: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoanView {
    pub pool: Address,
    pub collateral: Address,
    pub collateral_amount: i128,
    pub debt_amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limits {
    pub venues: Vec<Venue>,
    pub max_order_notional: i128,
    pub max_position_notional: i128,
    pub max_leverage_bps: u32,
    pub expires_at_ledger: u32,
    pub heartbeat_ledgers: u32,
    pub unwind_bounty: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MandateState {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub router: Address,
    pub limits: Limits,
    pub mode: Mode,
    pub lifecycle: Lifecycle,
    pub last_heartbeat_ledger: u32,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MandateError {
    NotOwner = 1,
    NotAgent = 2,
    NotActive = 3,
    ModeForbids = 4,
    ModeLoosenByAgent = 5,
    VenueNotAllowed = 6,
    OrderTooLarge = 7,
    LeverageTooHigh = 8,
    PositionTooLarge = 9,
    Expired = 10,
    NotUnwindable = 11,
    InvalidLimits = 12,
    MissingPrice = 13,
    InsufficientBalance = 14,
    VenueInUse = 15,
    LoanExists = 16,
    NoLoan = 17,
    RefinanceIncomplete = 18,
    UnsupportedLoan = 19,
    DebtAboveLimit = 20,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Owner,
    Agent,
    Token,
    Router,
    Limits,
    Mode,
    Lifecycle,
    LastHeartbeatLedger,
    IdlePools,
    Loan,
}

#[contracttype]
#[derive(Clone, Debug)]
struct RouterCall {
    args: Vec<Val>,
    contract: Address,
    func: Symbol,
}

#[contractevent(topics = ["mode"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModeEvent {
    pub from: Mode,
    pub to: Mode,
    pub by: Address,
}

#[contractevent(topics = ["heartbeat"], data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HeartbeatEvent {
    pub ledger: u32,
}

#[contractevent(topics = ["open"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OpenEvent {
    pub market: Address,
    pub is_long: bool,
    pub notional: i128,
    pub margin: i128,
    pub order_id: u32,
}

#[contractevent(topics = ["reduce"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReduceEvent {
    pub market: Address,
    pub is_long: bool,
    pub notional: i128,
    pub order_id: u32,
}

#[contractevent(topics = ["kill"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KillEvent {}

#[contractevent(topics = ["unwind"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnwindEvent {
    pub reason: UnwindReason,
    pub caller: Address,
    pub bounty: i128,
    pub to_owner: i128,
}

#[contractevent(topics = ["withdraw"], data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawEvent {
    pub amount: i128,
}

#[contractevent(topics = ["deposit"], data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositEvent {
    pub amount: i128,
}

#[contractevent(topics = ["supply_idle"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SupplyIdleEvent {
    pub pool: Address,
    pub amount: i128,
}

#[contractevent(topics = ["recall_idle"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecallIdleEvent {
    pub pool: Address,
    pub amount: i128,
}

#[contractevent(topics = ["open_loan"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OpenLoanEvent {
    pub pool: Address,
    pub collateral: Address,
    pub collateral_amount: i128,
    pub borrow_amount: i128,
}

#[contractevent(topics = ["close_loan"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CloseLoanEvent {
    pub pool: Address,
    pub collateral: Address,
    pub repaid: i128,
    pub collateral_returned: i128,
}

#[contractevent(topics = ["refinance"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RefinanceEvent {
    pub from: Address,
    pub to: Address,
    pub debt: i128,
    pub collateral: i128,
}

#[contractevent(topics = ["adopt_loan"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdoptLoanEvent {
    pub from_pool: Address,
    pub to_pool: Address,
    pub collateral: Address,
    pub collateral_amount: i128,
    pub debt_limit: i128,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Actor {
    Owner,
    Agent,
}

pub fn check_mode_transition(
    actor: Actor,
    from: Mode,
    to: Mode,
    lifecycle: Lifecycle,
) -> Result<(), MandateError> {
    if lifecycle != Lifecycle::Active {
        return Err(MandateError::NotActive);
    }
    match actor {
        Actor::Owner => Ok(()),
        Actor::Agent => {
            if to >= from {
                Ok(())
            } else {
                Err(MandateError::ModeLoosenByAgent)
            }
        }
    }
}

fn validate_limits(limits: &Limits, now: u32) -> Result<(), MandateError> {
    if limits.venues.is_empty()
        || limits.max_order_notional <= 0
        || limits.max_position_notional <= 0
        || limits.max_leverage_bps == 0
        || limits.unwind_bounty < 0
        || limits.expires_at_ledger <= now
        || limits.heartbeat_ledgers == 0
    {
        return Err(MandateError::InvalidLimits);
    }
    Ok(())
}

fn compute_unwindable(
    lifecycle: Lifecycle,
    now: u32,
    expires_at_ledger: u32,
    last_heartbeat_ledger: u32,
    heartbeat_ledgers: u32,
) -> Option<UnwindReason> {
    match lifecycle {
        Lifecycle::Unwound => None,
        Lifecycle::Killed => Some(UnwindReason::Killed),
        Lifecycle::Active => {
            if now >= expires_at_ledger {
                Some(UnwindReason::Expired)
            } else if now > last_heartbeat_ledger.saturating_add(heartbeat_ledgers) {
                Some(UnwindReason::HeartbeatLapsed)
            } else {
                None
            }
        }
    }
}

fn is_perp_allowed(venues: &Vec<Venue>, market: &Address) -> bool {
    for venue in venues.iter() {
        if let Venue::Perp(addr) = venue {
            if &addr == market {
                return true;
            }
        }
    }
    false
}

fn is_lending_allowed(venues: &Vec<Venue>, pool: &Address) -> bool {
    for venue in venues.iter() {
        if let Venue::Lending(addr) = venue {
            if &addr == pool {
                return true;
            }
        }
    }
    false
}

fn is_refinancer_allowed(venues: &Vec<Venue>, receiver: &Address) -> bool {
    for venue in venues.iter() {
        if let Venue::Refinancer(addr) = venue {
            if &addr == receiver {
                return true;
            }
        }
    }
    false
}

fn read_idle_pools(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::IdlePools)
        .unwrap_or_else(|| Vec::new(env))
}

fn is_idle_pool(env: &Env, pool: &Address) -> bool {
    read_idle_pools(env).contains(pool)
}

fn add_idle_pool(env: &Env, pool: &Address) {
    let mut pools = read_idle_pools(env);
    if !pools.contains(pool) {
        pools.push_back(pool.clone());
        env.storage().instance().set(&DataKey::IdlePools, &pools);
    }
}

fn remove_idle_pool(env: &Env, pool: &Address) {
    let pools = read_idle_pools(env);
    if !pools.contains(pool) {
        return;
    }
    let mut next = Vec::new(env);
    for p in pools.iter() {
        if &p != pool {
            next.push_back(p);
        }
    }
    env.storage().instance().set(&DataKey::IdlePools, &next);
}

fn read_loan(env: &Env) -> Option<LoanRecord> {
    env.storage().instance().get(&DataKey::Loan)
}

fn authorize_token_transfer_to_pool(
    env: &Env,
    token_addr: &Address,
    self_addr: &Address,
    pool: &Address,
    amount: i128,
) {
    if amount <= 0 {
        return;
    }
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token_addr.clone(),
                fn_name: symbol_short!("transfer"),
                args: vec![
                    env,
                    self_addr.into_val(env),
                    pool.into_val(env),
                    amount.into_val(env),
                ],
            },
            sub_invocations: Vec::new(env),
        }),
    ]);
}

fn recall_from_pool(env: &Env, pool: &Address, token_addr: &Address, amount: i128) -> i128 {
    let self_addr = env.current_contract_address();
    let pool_client = blend::PoolClient::new(env, pool);
    let positions = pool_client.get_positions(&self_addr);
    let reserve = pool_client.get_reserve(token_addr);
    let idx = blend::reserve_index(env, &reserve);
    let shares = positions.supply.get(idx).unwrap_or(0);
    if shares <= 0 {
        remove_idle_pool(env, pool);
        return 0;
    }

    let available = blend::floor_underlying(shares, reserve.data.b_rate);
    let req_amount = if amount == i128::MAX {
        blend::withdrawal_limit(shares, reserve.data.b_rate)
    } else {
        amount.min(available)
    };
    if req_amount <= 0 {
        return 0;
    }

    let token_client = token::Client::new(env, token_addr);
    let before = token_client.balance(&self_addr);
    let post_pos = pool_client.submit(
        &self_addr,
        &self_addr,
        &self_addr,
        &vec![
            env,
            blend::Request {
                address: token_addr.clone(),
                amount: req_amount,
                request_type: blend::WITHDRAW,
            },
        ],
    );
    if post_pos.supply.get(idx).unwrap_or(0) <= 0 {
        remove_idle_pool(env, pool);
    }
    token_client.balance(&self_addr) - before
}

fn has_positive_entries(map: &Map<u32, i128>) -> bool {
    for val in map.values().iter() {
        if val > 0 {
            return true;
        }
    }
    false
}

fn single_positive_entry(map: &Map<u32, i128>) -> Result<(u32, i128), MandateError> {
    let mut found: Option<(u32, i128)> = None;
    for (idx, val) in map.iter() {
        if val > 0 {
            if found.is_some() {
                return Err(MandateError::UnsupportedLoan);
            }
            found = Some((idx, val));
        }
    }
    found.ok_or(MandateError::UnsupportedLoan)
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn read_owner(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Owner)
        .expect("mandate owner not initialized")
}

fn read_agent(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Agent)
        .expect("mandate agent not initialized")
}

fn read_token(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Token)
        .expect("mandate token not initialized")
}

fn read_router(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Router)
        .expect("mandate router not initialized")
}

fn read_limits(env: &Env) -> Limits {
    env.storage()
        .instance()
        .get(&DataKey::Limits)
        .expect("mandate limits not initialized")
}

fn read_mode(env: &Env) -> Mode {
    env.storage()
        .instance()
        .get(&DataKey::Mode)
        .expect("mandate mode not initialized")
}

fn read_lifecycle(env: &Env) -> Lifecycle {
    env.storage()
        .instance()
        .get(&DataKey::Lifecycle)
        .expect("mandate lifecycle not initialized")
}

fn read_last_heartbeat(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::LastHeartbeatLedger)
        .expect("mandate heartbeat not initialized")
}

fn read_market_exec_fee(env: &Env, market: &Address) -> i128 {
    let res = env.try_invoke_contract::<Map<Symbol, Val>, soroban_sdk::Error>(
        market,
        &Symbol::new(env, "get_config"),
        Vec::new(env),
    );
    match res {
        Ok(Ok(cfg)) => cfg
            .get(Symbol::new(env, "exec_fee"))
            .and_then(|v| i128::try_from_val(env, &v).ok())
            .unwrap_or(0),
        _ => 0,
    }
}

fn read_position_notional(env: &Env, market: &Address, user: &Address, is_long: bool) -> i128 {
    let args: Vec<Val> = vec![env, user.into_val(env), is_long.into_val(env)];
    let res = env.try_invoke_contract::<Map<Symbol, Val>, soroban_sdk::Error>(
        market,
        &Symbol::new(env, "get_position"),
        args,
    );
    // Only "no position" may read as zero. Any other failure must trap, or unwind
    // could finalize as Unwound while a position it failed to read is still open.
    match res {
        Ok(Ok(pos)) => pos
            .get(symbol_short!("notional"))
            .and_then(|v| i128::try_from_val(env, &v).ok())
            .expect("market.get_position returned no notional"),
        Err(Ok(e)) if e == soroban_sdk::Error::from_contract_error(ZENEX_POSITION_NOT_FOUND) => 0,
        _ => panic!("market.get_position failed"),
    }
}

fn open_perp_exec_fee_reserve(env: &Env, venues: &Vec<Venue>, self_addr: &Address) -> i128 {
    let mut reserve: i128 = 0;
    for venue in venues.iter() {
        if let Venue::Perp(market) = venue {
            let mut open_sides: i128 = 0;
            if read_position_notional(env, &market, self_addr, true) > 0 {
                open_sides += 1;
            }
            if read_position_notional(env, &market, self_addr, false) > 0 {
                open_sides += 1;
            }
            if open_sides > 0 {
                let exec_fee = read_market_exec_fee(env, &market);
                reserve = reserve.saturating_add(exec_fee.saturating_mul(open_sides));
            }
        }
    }
    reserve
}

fn order_expiration(env: &Env) -> u32 {
    // Zenex rejects an expiration below the ledger sequence; the max keeps it valid when tests run at timestamp 0.
    let ts_u32 = u32::try_from(env.ledger().timestamp()).unwrap_or(u32::MAX);
    ts_u32
        .max(env.ledger().sequence())
        .saturating_add(ORDER_EXPIRATION_BUFFER)
}

fn router_create_and_fill(
    env: &Env,
    router: &Address,
    token: &Address,
    market: &Address,
    is_long: bool,
    kind: u32,
    notional: i128,
    margin: i128,
    price_bound: i128,
    price: Bytes,
) -> u32 {
    let self_addr = env.current_contract_address();
    let expiration = order_expiration(env);
    let create_order_fn = Symbol::new(env, "create_order");

    let create_args: Vec<Val> = vec![
        env,
        self_addr.into_val(env),
        is_long.into_val(env),
        kind.into_val(env),
        notional.into_val(env),
        margin.into_val(env),
        0i128.into_val(env),
        price_bound.into_val(env),
        expiration.into_val(env),
    ];

    let exec_fee = read_market_exec_fee(env, market);
    let escrow = margin.saturating_add(exec_fee);

    let sub_invocations = if escrow > 0 {
        vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token.clone(),
                    fn_name: symbol_short!("transfer"),
                    args: vec![
                        env,
                        self_addr.into_val(env),
                        market.into_val(env),
                        escrow.into_val(env),
                    ],
                },
                sub_invocations: Vec::new(env),
            }),
        ]
    } else {
        Vec::new(env)
    };

    // Router does not require_auth(user), so Mandate pre-authorizes the non-root
    // market.create_order call and its nested token.transfer escrow.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: market.clone(),
                fn_name: create_order_fn.clone(),
                args: create_args.clone(),
            },
            sub_invocations,
        }),
    ]);

    let call = RouterCall {
        args: create_args,
        contract: market.clone(),
        func: create_order_fn,
    };

    let router_args: Vec<Val> = vec![
        env,
        vec![env, call].into_val(env),
        self_addr.into_val(env),
        self_addr.into_val(env),
        price.into_val(env),
    ];

    let results: Vec<Val> =
        env.invoke_contract(router, &Symbol::new(env, "create_and_fill"), router_args);
    let first = results
        .get(0)
        .expect("router.create_and_fill returned empty results");
    u32::try_from_val(env, &first).expect("router.create_and_fill[0] is not u32 order id")
}

fn execute_open(
    env: Env,
    fund_pool: Option<Address>,
    market: Address,
    is_long: bool,
    notional: i128,
    margin: i128,
    price_bound: i128,
    price: Bytes,
) -> Result<u32, MandateError> {
    let agent = read_agent(&env);
    agent.require_auth();
    if read_lifecycle(&env) != Lifecycle::Active {
        return Err(MandateError::NotActive);
    }
    if read_mode(&env) != Mode::Normal {
        return Err(MandateError::ModeForbids);
    }

    let limits = read_limits(&env);
    if env.ledger().sequence() >= limits.expires_at_ledger {
        return Err(MandateError::Expired);
    }
    if !is_perp_allowed(&limits.venues, &market) {
        return Err(MandateError::VenueNotAllowed);
    }
    if notional <= 0 {
        return Err(MandateError::InvalidLimits);
    }
    if notional > limits.max_order_notional {
        return Err(MandateError::OrderTooLarge);
    }
    if margin <= 0 {
        return Err(MandateError::LeverageTooHigh);
    }
    let lhs = notional
        .checked_mul(LEVERAGE_BPS_DENOM)
        .ok_or(MandateError::LeverageTooHigh)?;
    let rhs = margin
        .checked_mul(limits.max_leverage_bps as i128)
        .ok_or(MandateError::LeverageTooHigh)?;
    if lhs > rhs {
        return Err(MandateError::LeverageTooHigh);
    }

    let self_addr = env.current_contract_address();
    let token_addr = read_token(&env);
    if let Some(pool) = fund_pool {
        if !is_idle_pool(&env, &pool) {
            return Err(MandateError::VenueNotAllowed);
        }
        let exec_fee = read_market_exec_fee(&env, &market);
        let needed = margin
            .checked_add(exec_fee)
            .ok_or(MandateError::InsufficientBalance)?;
        let token_client = token::Client::new(&env, &token_addr);
        let balance = token_client.balance(&self_addr);
        if needed > balance {
            let shortfall = needed - balance;
            let received = recall_from_pool(&env, &pool, &token_addr, shortfall);
            if received > 0 {
                RecallIdleEvent {
                    pool,
                    amount: received,
                }
                .publish(&env);
            }
            if token_client.balance(&self_addr) < needed {
                return Err(MandateError::InsufficientBalance);
            }
        }
    }

    let router = read_router(&env);
    let order_id = router_create_and_fill(
        &env,
        &router,
        &token_addr,
        &market,
        is_long,
        ORDER_KIND_MARKET_INCREASE,
        notional,
        margin,
        price_bound,
        price,
    );

    let post_notional = read_position_notional(&env, &market, &self_addr, is_long);
    if post_notional > limits.max_position_notional {
        return Err(MandateError::PositionTooLarge);
    }

    bump_instance(&env);
    OpenEvent {
        market,
        is_long,
        notional,
        margin,
        order_id,
    }
    .publish(&env);
    Ok(order_id)
}

#[contract]
pub struct MandateContract;

#[contractimpl]
impl MandateContract {
    pub fn __constructor(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        router: Address,
        limits: Limits,
    ) -> Result<(), MandateError> {
        owner.require_auth();
        let now = env.ledger().sequence();
        validate_limits(&limits, now)?;

        let store = env.storage().instance();
        store.set(&DataKey::Owner, &owner);
        store.set(&DataKey::Agent, &agent);
        store.set(&DataKey::Token, &token);
        store.set(&DataKey::Router, &router);
        store.set(&DataKey::Limits, &limits);
        store.set(&DataKey::Mode, &Mode::Stopped);
        store.set(&DataKey::Lifecycle, &Lifecycle::Active);
        store.set(&DataKey::LastHeartbeatLedger, &now);
        bump_instance(&env);
        Ok(())
    }

    pub fn deposit(env: Env, amount: i128) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }
        if amount <= 0 {
            return Err(MandateError::InsufficientBalance);
        }

        let token_addr = read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&owner, &env.current_contract_address(), &amount);

        bump_instance(&env);
        DepositEvent { amount }.publish(&env);
        Ok(())
    }

    pub fn withdraw(env: Env, amount: i128) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        let lifecycle = read_lifecycle(&env);
        if lifecycle == Lifecycle::Unwound {
            return Err(MandateError::NotActive);
        }
        if amount <= 0 {
            return Err(MandateError::InsufficientBalance);
        }

        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        let balance = token_client.balance(&self_addr);
        let limits = read_limits(&env);
        let reserve = open_perp_exec_fee_reserve(&env, &limits.venues, &self_addr);
        let available = balance.saturating_sub(reserve);
        if amount > available {
            return Err(MandateError::InsufficientBalance);
        }

        token_client.transfer(&self_addr, &owner, &amount);

        bump_instance(&env);
        WithdrawEvent { amount }.publish(&env);
        Ok(())
    }

    pub fn set_mode(env: Env, caller: Address, to: Mode) -> Result<(), MandateError> {
        caller.require_auth();
        let owner = read_owner(&env);
        let agent = read_agent(&env);
        let actor = if caller == owner {
            Actor::Owner
        } else if caller == agent {
            Actor::Agent
        } else {
            return Err(MandateError::NotOwner);
        };

        let from = read_mode(&env);
        let lifecycle = read_lifecycle(&env);
        check_mode_transition(actor, from, to, lifecycle)?;

        env.storage().instance().set(&DataKey::Mode, &to);
        bump_instance(&env);
        ModeEvent {
            from,
            to,
            by: caller,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_limits(env: Env, limits: Limits) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }
        validate_limits(&limits, env.ledger().sequence())?;

        let self_addr = env.current_contract_address();
        let old_limits = read_limits(&env);
        for venue in old_limits.venues.iter() {
            if let Venue::Perp(market) = venue {
                if !is_perp_allowed(&limits.venues, &market)
                    && (read_position_notional(&env, &market, &self_addr, true) > 0
                        || read_position_notional(&env, &market, &self_addr, false) > 0)
                {
                    return Err(MandateError::VenueInUse);
                }
            }
        }
        for pool in read_idle_pools(&env).iter() {
            if !is_lending_allowed(&limits.venues, &pool) {
                return Err(MandateError::VenueInUse);
            }
        }
        if let Some(loan) = read_loan(&env) {
            if !is_lending_allowed(&limits.venues, &loan.pool) {
                return Err(MandateError::VenueInUse);
            }
        }

        env.storage().instance().set(&DataKey::Limits, &limits);
        bump_instance(&env);
        Ok(())
    }

    pub fn set_agent(env: Env, agent: Address) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }

        env.storage().instance().set(&DataKey::Agent, &agent);
        bump_instance(&env);
        Ok(())
    }

    pub fn heartbeat(env: Env) -> Result<(), MandateError> {
        let agent = read_agent(&env);
        agent.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }

        let now = env.ledger().sequence();
        env.storage()
            .instance()
            .set(&DataKey::LastHeartbeatLedger, &now);
        bump_instance(&env);
        HeartbeatEvent { ledger: now }.publish(&env);
        Ok(())
    }

    pub fn open(
        env: Env,
        market: Address,
        is_long: bool,
        notional: i128,
        margin: i128,
        price_bound: i128,
        price: Bytes,
    ) -> Result<u32, MandateError> {
        execute_open(env, None, market, is_long, notional, margin, price_bound, price)
    }

    pub fn open_funded(
        env: Env,
        pool: Address,
        market: Address,
        is_long: bool,
        notional: i128,
        margin: i128,
        price_bound: i128,
        price: Bytes,
    ) -> Result<u32, MandateError> {
        execute_open(
            env,
            Some(pool),
            market,
            is_long,
            notional,
            margin,
            price_bound,
            price,
        )
    }

    pub fn supply_idle(env: Env, pool: Address, amount: i128) -> Result<(), MandateError> {
        let agent = read_agent(&env);
        agent.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }
        if read_mode(&env) != Mode::Normal {
            return Err(MandateError::ModeForbids);
        }

        let limits = read_limits(&env);
        if env.ledger().sequence() >= limits.expires_at_ledger {
            return Err(MandateError::Expired);
        }
        if !is_lending_allowed(&limits.venues, &pool) {
            return Err(MandateError::VenueNotAllowed);
        }

        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        let balance = token_client.balance(&self_addr);
        if amount <= 0 || amount > balance {
            return Err(MandateError::InsufficientBalance);
        }

        authorize_token_transfer_to_pool(&env, &token_addr, &self_addr, &pool, amount);
        blend::PoolClient::new(&env, &pool).submit(
            &self_addr,
            &self_addr,
            &self_addr,
            &vec![
                &env,
                blend::Request {
                    address: token_addr,
                    amount,
                    request_type: blend::SUPPLY,
                },
            ],
        );

        add_idle_pool(&env, &pool);
        bump_instance(&env);
        SupplyIdleEvent { pool, amount }.publish(&env);
        Ok(())
    }

    pub fn recall_idle(
        env: Env,
        caller: Address,
        pool: Address,
        amount: i128,
    ) -> Result<i128, MandateError> {
        caller.require_auth();
        let owner = read_owner(&env);
        let agent = read_agent(&env);
        if caller != owner && caller != agent {
            return Err(MandateError::NotOwner);
        }
        if read_lifecycle(&env) == Lifecycle::Unwound {
            return Err(MandateError::NotActive);
        }
        if !is_idle_pool(&env, &pool) {
            return Err(MandateError::VenueNotAllowed);
        }
        if amount <= 0 {
            return Err(MandateError::InsufficientBalance);
        }

        let token_addr = read_token(&env);
        let received = recall_from_pool(&env, &pool, &token_addr, amount);
        bump_instance(&env);
        RecallIdleEvent {
            pool,
            amount: received,
        }
        .publish(&env);
        Ok(received)
    }

    pub fn open_loan(
        env: Env,
        pool: Address,
        collateral: Address,
        collateral_amount: i128,
        borrow_amount: i128,
    ) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }

        let limits = read_limits(&env);
        if env.ledger().sequence() >= limits.expires_at_ledger {
            return Err(MandateError::Expired);
        }
        if !is_lending_allowed(&limits.venues, &pool) {
            return Err(MandateError::VenueNotAllowed);
        }
        if read_loan(&env).is_some() {
            return Err(MandateError::LoanExists);
        }

        let token_addr = read_token(&env);
        if collateral == token_addr || collateral_amount <= 0 || borrow_amount <= 0 {
            return Err(MandateError::InvalidLimits);
        }

        let self_addr = env.current_contract_address();
        token::Client::new(&env, &collateral).transfer(&owner, &self_addr, &collateral_amount);

        authorize_token_transfer_to_pool(&env, &collateral, &self_addr, &pool, collateral_amount);
        blend::PoolClient::new(&env, &pool).submit(
            &self_addr,
            &self_addr,
            &self_addr,
            &vec![
                &env,
                blend::Request {
                    address: collateral.clone(),
                    amount: collateral_amount,
                    request_type: blend::SUPPLY_COLLATERAL,
                },
                blend::Request {
                    address: token_addr,
                    amount: borrow_amount,
                    request_type: blend::BORROW,
                },
            ],
        );

        env.storage().instance().set(
            &DataKey::Loan,
            &LoanRecord {
                pool: pool.clone(),
                collateral: collateral.clone(),
            },
        );
        bump_instance(&env);
        OpenLoanEvent {
            pool,
            collateral,
            collateral_amount,
            borrow_amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn close_loan(env: Env, top_up: i128) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        let loan = read_loan(&env).ok_or(MandateError::NoLoan)?;
        if top_up < 0 {
            return Err(MandateError::InvalidLimits);
        }

        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        if top_up > 0 {
            token_client.transfer(&owner, &self_addr, &top_up);
        }

        let pool_client = blend::PoolClient::new(&env, &loan.pool);
        let positions = pool_client.get_positions(&self_addr);
        let debt_res = pool_client.get_reserve(&token_addr);
        let debt_idx = blend::reserve_index(&env, &debt_res);
        let collat_res = pool_client.get_reserve(&loan.collateral);
        let collat_idx = blend::reserve_index(&env, &collat_res);

        let debt_shares = positions.liabilities.get(debt_idx).unwrap_or(0);
        let collat_shares = positions.collateral.get(collat_idx).unwrap_or(0);
        let exact_debt = blend::ceil_underlying(debt_shares, debt_res.data.d_rate);
        for pool in read_idle_pools(&env).iter() {
            let shortfall = exact_debt - token_client.balance(&self_addr);
            if shortfall <= 0 {
                break;
            }
            let received = recall_from_pool(&env, &pool, &token_addr, shortfall);
            if received > 0 {
                RecallIdleEvent {
                    pool,
                    amount: received,
                }
                .publish(&env);
            }
        }
        if token_client.balance(&self_addr) < exact_debt {
            return Err(MandateError::InsufficientBalance);
        }

        let mut requests = Vec::new(&env);
        if exact_debt > 0 {
            requests.push_back(blend::Request {
                address: token_addr.clone(),
                amount: exact_debt,
                request_type: blend::REPAY,
            });
        }
        if collat_shares > 0 {
            requests.push_back(blend::Request {
                address: loan.collateral.clone(),
                amount: blend::withdrawal_limit(collat_shares, collat_res.data.b_rate),
                request_type: blend::WITHDRAW_COLLATERAL,
            });
        }

        let collat_client = token::Client::new(&env, &loan.collateral);
        let owner_collat_before = collat_client.balance(&owner);
        if !requests.is_empty() {
            authorize_token_transfer_to_pool(&env, &token_addr, &self_addr, &loan.pool, exact_debt);
            pool_client.submit(&self_addr, &self_addr, &owner, &requests);
        }
        let collateral_returned = collat_client.balance(&owner) - owner_collat_before;

        env.storage().instance().remove(&DataKey::Loan);
        if read_lifecycle(&env) == Lifecycle::Unwound {
            let rem = token_client.balance(&self_addr);
            if rem > 0 {
                token_client.transfer(&self_addr, &owner, &rem);
            }
        }

        bump_instance(&env);
        CloseLoanEvent {
            pool: loan.pool,
            collateral: loan.collateral,
            repaid: exact_debt,
            collateral_returned,
        }
        .publish(&env);
        Ok(())
    }

    pub fn refinance(
        env: Env,
        to_pool: Address,
        receiver: Address,
    ) -> Result<(), MandateError> {
        let agent = read_agent(&env);
        agent.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }
        if read_mode(&env) != Mode::Normal {
            return Err(MandateError::ModeForbids);
        }

        let limits = read_limits(&env);
        if env.ledger().sequence() >= limits.expires_at_ledger {
            return Err(MandateError::Expired);
        }
        let loan = read_loan(&env).ok_or(MandateError::NoLoan)?;
        if !is_lending_allowed(&limits.venues, &to_pool)
            || !is_refinancer_allowed(&limits.venues, &receiver)
        {
            return Err(MandateError::VenueNotAllowed);
        }
        if to_pool == loan.pool {
            return Err(MandateError::InvalidLimits);
        }

        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let from_pool = loan.pool.clone();
        let src = blend::PoolClient::new(&env, &from_pool);
        let positions = src.get_positions(&self_addr);
        let debt_res = src.get_reserve(&token_addr);
        let debt_idx = blend::reserve_index(&env, &debt_res);
        let collat_res = src.get_reserve(&loan.collateral);
        let collat_idx = blend::reserve_index(&env, &collat_res);

        let debt_shares = positions.liabilities.get(debt_idx).unwrap_or(0);
        let collat_shares = positions.collateral.get(collat_idx).unwrap_or(0);
        let exact_debt = blend::ceil_underlying(debt_shares, debt_res.data.d_rate);
        let collat_amount = blend::floor_underlying(collat_shares, collat_res.data.b_rate);
        if exact_debt <= 0 || collat_amount <= 0 {
            return Err(MandateError::RefinanceIncomplete);
        }

        let collat_withdraw_limit = blend::withdrawal_limit(collat_shares, collat_res.data.b_rate);
        let current_ledger = env.ledger().sequence();

        token::Client::new(&env, &loan.collateral).approve(
            &self_addr,
            &to_pool,
            &collat_amount,
            &current_ledger,
        );

        let receiver_requests: Vec<blend::Request> = vec![
            &env,
            blend::Request {
                address: token_addr.clone(),
                amount: exact_debt,
                request_type: blend::REPAY,
            },
            blend::Request {
                address: loan.collateral.clone(),
                amount: collat_withdraw_limit,
                request_type: blend::WITHDRAW_COLLATERAL,
            },
        ];

        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: receiver.clone(),
                    fn_name: Symbol::new(&env, "exec_op"),
                    args: vec![
                        &env,
                        self_addr.into_val(&env),
                        token_addr.into_val(&env),
                        exact_debt.into_val(&env),
                        0i128.into_val(&env),
                    ],
                },
                sub_invocations: vec![
                    &env,
                    InvokerContractAuthEntry::Contract(SubContractInvocation {
                        context: ContractContext {
                            contract: from_pool.clone(),
                            fn_name: Symbol::new(&env, "submit_with_allowance"),
                            args: vec![
                                &env,
                                self_addr.into_val(&env),
                                receiver.into_val(&env),
                                self_addr.into_val(&env),
                                receiver_requests.into_val(&env),
                            ],
                        },
                        sub_invocations: Vec::new(&env),
                    }),
                ],
            }),
        ]);

        let flash = blend::FlashLoan {
            amount: exact_debt,
            asset: token_addr.clone(),
            contract: receiver,
        };
        let dest_requests: Vec<blend::Request> = vec![
            &env,
            blend::Request {
                address: loan.collateral.clone(),
                amount: collat_amount,
                request_type: blend::SUPPLY_COLLATERAL,
            },
        ];

        let dest = blend::PoolClient::new(&env, &to_pool);
        let dest_pos = dest.flash_loan(&self_addr, &flash, &dest_requests);

        let src_after = src.get_positions(&self_addr);
        if has_positive_entries(&src_after.liabilities)
            || has_positive_entries(&src_after.collateral)
        {
            return Err(MandateError::RefinanceIncomplete);
        }

        let dest_debt_idx = blend::reserve_index(&env, &dest.get_reserve(&token_addr));
        let dest_collat_idx = blend::reserve_index(&env, &dest.get_reserve(&loan.collateral));
        if dest_pos.liabilities.get(dest_debt_idx).unwrap_or(0) <= 0
            || dest_pos.collateral.get(dest_collat_idx).unwrap_or(0) <= 0
        {
            return Err(MandateError::RefinanceIncomplete);
        }

        env.storage().instance().set(
            &DataKey::Loan,
            &LoanRecord {
                pool: to_pool.clone(),
                collateral: loan.collateral,
            },
        );
        bump_instance(&env);
        RefinanceEvent {
            from: from_pool,
            to: to_pool,
            debt: exact_debt,
            collateral: collat_amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn adopt_loan(
        env: Env,
        from_pool: Address,
        to_pool: Address,
        receiver: Address,
        debt_limit: i128,
    ) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }

        let limits = read_limits(&env);
        if env.ledger().sequence() >= limits.expires_at_ledger {
            return Err(MandateError::Expired);
        }
        if !is_lending_allowed(&limits.venues, &to_pool) {
            return Err(MandateError::VenueNotAllowed);
        }
        if read_loan(&env).is_some() {
            return Err(MandateError::LoanExists);
        }
        if from_pool == to_pool || debt_limit <= 0 {
            return Err(MandateError::InvalidLimits);
        }

        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let src = blend::PoolClient::new(&env, &from_pool);
        let positions = src.get_positions(&owner);
        let assets = src.get_reserve_list();

        let (debt_idx, debt_shares) = single_positive_entry(&positions.liabilities)?;
        let debt_asset = assets.get(debt_idx).ok_or(MandateError::UnsupportedLoan)?;
        if debt_asset != token_addr {
            return Err(MandateError::UnsupportedLoan);
        }

        let (collat_idx, collat_shares) = single_positive_entry(&positions.collateral)?;
        let collat_asset = assets.get(collat_idx).ok_or(MandateError::UnsupportedLoan)?;
        if collat_asset == token_addr {
            return Err(MandateError::UnsupportedLoan);
        }

        let debt_res = src.get_reserve(&token_addr);
        let collat_res = src.get_reserve(&collat_asset);
        let exact_debt = blend::ceil_underlying(debt_shares, debt_res.data.d_rate);
        let collat_amount = blend::floor_underlying(collat_shares, collat_res.data.b_rate);
        if exact_debt <= 0 || collat_amount <= 0 {
            return Err(MandateError::UnsupportedLoan);
        }
        if exact_debt > debt_limit {
            return Err(MandateError::DebtAboveLimit);
        }

        let current_ledger = env.ledger().sequence();
        token::Client::new(&env, &collat_asset).approve(
            &self_addr,
            &to_pool,
            &collat_amount,
            &current_ledger,
        );

        let _: Val = env.invoke_contract(
            &receiver,
            &Symbol::new(&env, "begin"),
            vec![
                &env,
                self_addr.into_val(&env),
                owner.into_val(&env),
                from_pool.into_val(&env),
            ],
        );

        // authorize_as_current_contract applies only to the next contract call (flash_loan).
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: receiver.clone(),
                    fn_name: Symbol::new(&env, "exec_op"),
                    args: vec![
                        &env,
                        self_addr.into_val(&env),
                        token_addr.into_val(&env),
                        debt_limit.into_val(&env),
                        0i128.into_val(&env),
                    ],
                },
                sub_invocations: Vec::new(&env),
            }),
        ]);

        let flash = blend::FlashLoan {
            amount: debt_limit,
            asset: token_addr.clone(),
            contract: receiver,
        };
        let dest_requests: Vec<blend::Request> = vec![
            &env,
            blend::Request {
                address: collat_asset.clone(),
                amount: collat_amount,
                request_type: blend::SUPPLY_COLLATERAL,
            },
        ];

        let dest = blend::PoolClient::new(&env, &to_pool);
        let dest_pos = dest.flash_loan(&self_addr, &flash, &dest_requests);

        let src_after = src.get_positions(&owner);
        if has_positive_entries(&src_after.liabilities)
            || has_positive_entries(&src_after.collateral)
        {
            return Err(MandateError::RefinanceIncomplete);
        }

        let dest_debt_idx = blend::reserve_index(&env, &dest.get_reserve(&token_addr));
        let dest_collat_idx = blend::reserve_index(&env, &dest.get_reserve(&collat_asset));
        if dest_pos.liabilities.get(dest_debt_idx).unwrap_or(0) <= 0
            || dest_pos.collateral.get(dest_collat_idx).unwrap_or(0) <= 0
        {
            return Err(MandateError::RefinanceIncomplete);
        }

        env.storage().instance().set(
            &DataKey::Loan,
            &LoanRecord {
                pool: to_pool.clone(),
                collateral: collat_asset.clone(),
            },
        );
        bump_instance(&env);
        AdoptLoanEvent {
            from_pool,
            to_pool,
            collateral: collat_asset,
            collateral_amount: collat_amount,
            debt_limit,
        }
        .publish(&env);
        Ok(())
    }

    pub fn reduce(
        env: Env,
        market: Address,
        is_long: bool,
        notional: i128,
        price_bound: i128,
        price: Bytes,
    ) -> Result<u32, MandateError> {
        let agent = read_agent(&env);
        agent.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }
        if read_mode(&env) > Mode::ReduceOnly {
            return Err(MandateError::ModeForbids);
        }

        let limits = read_limits(&env);
        if !is_perp_allowed(&limits.venues, &market) {
            return Err(MandateError::VenueNotAllowed);
        }
        if notional <= 0 {
            return Err(MandateError::InvalidLimits);
        }

        let router = read_router(&env);
        let token = read_token(&env);
        let order_id = router_create_and_fill(
            &env,
            &router,
            &token,
            &market,
            is_long,
            ORDER_KIND_MARKET_DECREASE,
            notional,
            0,
            price_bound,
            price,
        );

        bump_instance(&env);
        ReduceEvent {
            market,
            is_long,
            notional,
            order_id,
        }
        .publish(&env);
        Ok(order_id)
    }

    pub fn cancel(env: Env, market: Address, order_id: u32) -> Result<i128, MandateError> {
        let agent = read_agent(&env);
        agent.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }

        let limits = read_limits(&env);
        if !is_perp_allowed(&limits.venues, &market) {
            return Err(MandateError::VenueNotAllowed);
        }

        let self_addr = env.current_contract_address();
        let refund: i128 = env.invoke_contract(
            &market,
            &Symbol::new(&env, "cancel_order"),
            vec![&env, self_addr.into_val(&env), order_id.into_val(&env)],
        );

        bump_instance(&env);
        Ok(refund)
    }

    pub fn kill(env: Env) -> Result<(), MandateError> {
        let owner = read_owner(&env);
        owner.require_auth();
        if read_lifecycle(&env) != Lifecycle::Active {
            return Err(MandateError::NotActive);
        }

        let store = env.storage().instance();
        store.set(&DataKey::Lifecycle, &Lifecycle::Killed);
        store.set(&DataKey::Mode, &Mode::Stopped);
        bump_instance(&env);
        KillEvent {}.publish(&env);
        Ok(())
    }

    pub fn unwind(
        env: Env,
        caller: Address,
        prices: Map<Address, Bytes>,
    ) -> Result<i128, MandateError> {
        caller.require_auth();
        let reason = Self::unwindable(env.clone()).ok_or(MandateError::NotUnwindable)?;

        let self_addr = env.current_contract_address();
        let limits = read_limits(&env);
        let router = read_router(&env);
        let token_addr = read_token(&env);
        let owner = read_owner(&env);

        for pool in read_idle_pools(&env).iter() {
            let received = recall_from_pool(&env, &pool, &token_addr, i128::MAX);
            if received > 0 {
                RecallIdleEvent {
                    pool,
                    amount: received,
                }
                .publish(&env);
            }
        }

        for venue in limits.venues.iter() {
            if let Venue::Perp(market) = venue {
                let long_open = read_position_notional(&env, &market, &self_addr, true) > 0;
                let short_open = read_position_notional(&env, &market, &self_addr, false) > 0;
                if long_open || short_open {
                    let price = prices
                        .get(market.clone())
                        .ok_or(MandateError::MissingPrice)?;
                    if long_open {
                        router_create_and_fill(
                            &env,
                            &router,
                            &token_addr,
                            &market,
                            true,
                            ORDER_KIND_MARKET_DECREASE,
                            i128::MAX,
                            0,
                            0,
                            price.clone(),
                        );
                    }
                    if short_open {
                        router_create_and_fill(
                            &env,
                            &router,
                            &token_addr,
                            &market,
                            false,
                            ORDER_KIND_MARKET_DECREASE,
                            i128::MAX,
                            0,
                            0,
                            price,
                        );
                    }
                }
            }
        }

        let token_client = token::Client::new(&env, &token_addr);
        let balance_before_loan = token_client.balance(&self_addr);
        let reserved_bounty = limits.unwind_bounty.min(balance_before_loan);
        let available_for_loan = balance_before_loan - reserved_bounty;

        if let Some(loan) = read_loan(&env) {
            let pool_client = blend::PoolClient::new(&env, &loan.pool);
            let positions = pool_client.get_positions(&self_addr);
            let debt_res = pool_client.get_reserve(&token_addr);
            let debt_idx = blend::reserve_index(&env, &debt_res);
            let collat_res = pool_client.get_reserve(&loan.collateral);
            let collat_idx = blend::reserve_index(&env, &collat_res);

            let debt_shares = positions.liabilities.get(debt_idx).unwrap_or(0);
            let collat_shares = positions.collateral.get(collat_idx).unwrap_or(0);
            let exact_debt = blend::ceil_underlying(debt_shares, debt_res.data.d_rate);

            if available_for_loan >= exact_debt {
                let mut requests = Vec::new(&env);
                if exact_debt > 0 {
                    requests.push_back(blend::Request {
                        address: token_addr.clone(),
                        amount: exact_debt,
                        request_type: blend::REPAY,
                    });
                }
                if collat_shares > 0 {
                    requests.push_back(blend::Request {
                        address: loan.collateral.clone(),
                        amount: blend::withdrawal_limit(collat_shares, collat_res.data.b_rate),
                        request_type: blend::WITHDRAW_COLLATERAL,
                    });
                }
                if !requests.is_empty() {
                    authorize_token_transfer_to_pool(
                        &env,
                        &token_addr,
                        &self_addr,
                        &loan.pool,
                        exact_debt,
                    );
                    pool_client.submit(&self_addr, &self_addr, &owner, &requests);
                }
                env.storage().instance().remove(&DataKey::Loan);
            } else if available_for_loan > 0 {
                // Skip dust repayments that round down to zero debt shares in Blend.
                let repay_shares = available_for_loan
                    .checked_mul(blend::RATE_SCALE)
                    .map(|p| p / debt_res.data.d_rate)
                    .unwrap_or(0);
                if repay_shares > 0 {
                    authorize_token_transfer_to_pool(
                        &env,
                        &token_addr,
                        &self_addr,
                        &loan.pool,
                        available_for_loan,
                    );
                    pool_client.submit(
                        &self_addr,
                        &self_addr,
                        &self_addr,
                        &vec![
                            &env,
                            blend::Request {
                                address: token_addr.clone(),
                                amount: available_for_loan,
                                request_type: blend::REPAY,
                            },
                        ],
                    );
                }
            }
        }

        let balance = token_client.balance(&self_addr);
        let bounty = reserved_bounty.min(balance);
        let to_owner = balance - bounty;

        if bounty > 0 {
            token_client.transfer(&self_addr, &caller, &bounty);
        }
        if to_owner > 0 {
            token_client.transfer(&self_addr, &owner, &to_owner);
        }

        let store = env.storage().instance();
        store.set(&DataKey::Lifecycle, &Lifecycle::Unwound);
        store.set(&DataKey::Mode, &Mode::Stopped);
        bump_instance(&env);
        UnwindEvent {
            reason,
            caller,
            bounty,
            to_owner,
        }
        .publish(&env);
        Ok(to_owner)
    }

    pub fn loan(env: Env) -> Option<LoanView> {
        let loan = read_loan(&env)?;
        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let pool_client = blend::PoolClient::new(&env, &loan.pool);
        let positions = pool_client.get_positions(&self_addr);
        let debt_res = pool_client.get_reserve(&token_addr);
        let debt_idx = blend::reserve_index(&env, &debt_res);
        let collat_res = pool_client.get_reserve(&loan.collateral);
        let collat_idx = blend::reserve_index(&env, &collat_res);

        let debt_shares = positions.liabilities.get(debt_idx).unwrap_or(0);
        let collat_shares = positions.collateral.get(collat_idx).unwrap_or(0);
        Some(LoanView {
            pool: loan.pool,
            collateral: loan.collateral,
            collateral_amount: blend::floor_underlying(collat_shares, collat_res.data.b_rate),
            debt_amount: blend::ceil_underlying(debt_shares, debt_res.data.d_rate),
        })
    }

    pub fn idle_supplied(env: Env, pool: Address) -> i128 {
        if !is_idle_pool(&env, &pool) {
            return 0;
        }
        let self_addr = env.current_contract_address();
        let token_addr = read_token(&env);
        let pool_client = blend::PoolClient::new(&env, &pool);
        let positions = pool_client.get_positions(&self_addr);
        let reserve = pool_client.get_reserve(&token_addr);
        let idx = blend::reserve_index(&env, &reserve);
        let shares = positions.supply.get(idx).unwrap_or(0);
        blend::floor_underlying(shares, reserve.data.b_rate)
    }

    pub fn state(env: Env) -> MandateState {
        MandateState {
            owner: read_owner(&env),
            agent: read_agent(&env),
            token: read_token(&env),
            router: read_router(&env),
            limits: read_limits(&env),
            mode: read_mode(&env),
            lifecycle: read_lifecycle(&env),
            last_heartbeat_ledger: read_last_heartbeat(&env),
        }
    }

    pub fn unwindable(env: Env) -> Option<UnwindReason> {
        let lifecycle = read_lifecycle(&env);
        let limits = read_limits(&env);
        let last_heartbeat = read_last_heartbeat(&env);
        compute_unwindable(
            lifecycle,
            env.ledger().sequence(),
            limits.expires_at_ledger,
            last_heartbeat,
            limits.heartbeat_ledgers,
        )
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod lending_tests;
