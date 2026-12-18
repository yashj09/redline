#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Vec};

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

#[contract]
pub struct MandateContract;

#[contractimpl]
impl MandateContract {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_strictness_order() {
        assert!(Mode::Normal < Mode::ReduceOnly);
        assert!(Mode::ReduceOnly < Mode::Paused);
        assert!(Mode::Paused < Mode::Stopped);
    }
}
