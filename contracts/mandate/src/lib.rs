#![no_std]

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

        let router = read_router(&env);
        let token = read_token(&env);
        let order_id = router_create_and_fill(
            &env,
            &router,
            &token,
            &market,
            is_long,
            ORDER_KIND_MARKET_INCREASE,
            notional,
            margin,
            price_bound,
            price,
        );

        let self_addr = env.current_contract_address();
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
        let balance = token_client.balance(&self_addr);
        let bounty = limits.unwind_bounty.min(balance);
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
