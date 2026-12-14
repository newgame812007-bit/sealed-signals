//! Minimal SEP-40 price-oracle interface (the subset this contract uses).
//!
//! Reflector, RedStone and other SEP-40 feeds on Stellar expose
//! `lastprice(asset) -> Option<PriceData>` and `decimals() -> u32`.
//! The type layouts below must match the SEP-40 definitions exactly so the
//! cross-contract call decodes correctly.

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[allow(dead_code)]
#[contractclient(name = "OracleClient")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}
