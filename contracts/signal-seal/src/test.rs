#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, Symbol,
};

/// A tiny SEP-40 oracle for tests.
#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set(env: Env, asset: Symbol, price: i128, timestamp: u64) {
        env.storage().instance().set(&asset, &PriceData { price, timestamp });
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(s) => env.storage().instance().get(&s),
            Asset::Stellar(_) => None,
        }
    }
    pub fn decimals(_env: Env) -> u32 {
        14
    }
}

fn e(x: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(x as u32)
}

struct Ctx {
    env: Env,
    seal: SignalSealClient<'static>,
    oracle: MockOracleClient<'static>,
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let oracle_id = env.register(MockOracle, ());
    let oracle = MockOracleClient::new(&env, &oracle_id);
    let admin = Address::generate(&env);
    let id = env.register(SignalSeal, (admin, oracle_id.clone(), 600u64));
    let seal = SignalSealClient::new(&env, &id);
    Ctx { env, seal, oracle }
}

fn salt(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}

#[test]
fn seal_uses_oracle_entry_and_settles_win() {
    let c = setup();
    let btc = symbol_short!("BTC");
    c.oracle.set(&btc, &100_000, &1_000_000);
    let s = salt(&c.env, 7);
    let commit = c.seal.seal_of(&UP, &s);
    let id = c.seal.seal(&btc, &commit, &3600);
    assert_eq!(id, 0);
    assert_eq!(c.seal.signal(&0).entry, 100_000);

    c.env.ledger().set_timestamp(1_003_700);
    c.oracle.set(&btc, &101_000, &1_003_650);
    assert!(c.seal.settle(&0, &UP, &s));
    let st = c.seal.stats();
    assert_eq!((st.signals, st.settled, st.wins, st.losses), (1, 1, 1, 0));
    let sig = c.seal.signal(&0);
    assert!(sig.settled && sig.win);
    assert_eq!(sig.exit, 101_000);
}

#[test]
fn down_signal_loses_when_price_rises() {
    let c = setup();
    let eth = symbol_short!("ETH");
    c.oracle.set(&eth, &3_000, &1_000_000);
    let s = salt(&c.env, 9);
    c.seal.seal(&eth, &c.seal.seal_of(&DOWN, &s), &600);
    c.env.ledger().set_timestamp(1_000_700);
    c.oracle.set(&eth, &3_100, &1_000_650);
    assert!(!c.seal.settle(&0, &DOWN, &s));
    assert_eq!(c.seal.stats().losses, 1);
}

#[test]
fn wrong_reveal_rejected() {
    let c = setup();
    let btc = symbol_short!("BTC");
    c.oracle.set(&btc, &100, &1_000_000);
    let s = salt(&c.env, 1);
    c.seal.seal(&btc, &c.seal.seal_of(&UP, &s), &600);
    c.env.ledger().set_timestamp(1_000_700);
    c.oracle.set(&btc, &90, &1_000_690);
    // Seller tries to claim it was a DOWN call after seeing the price fall.
    let r = c.seal.try_settle(&0, &DOWN, &s);
    assert_eq!(r, Err(Ok(e(Error::BadReveal))));
}

#[test]
fn cannot_settle_early_or_twice() {
    let c = setup();
    let btc = symbol_short!("BTC");
    c.oracle.set(&btc, &100, &1_000_000);
    let s = salt(&c.env, 2);
    c.seal.seal(&btc, &c.seal.seal_of(&UP, &s), &600);
    assert_eq!(c.seal.try_settle(&0, &UP, &s), Err(Ok(e(Error::TooEarly))));

    c.env.ledger().set_timestamp(1_000_700);
    // Oracle has not published a price after the horizon yet.
    c.oracle.set(&btc, &120, &1_000_500);
    assert_eq!(c.seal.try_settle(&0, &UP, &s), Err(Ok(e(Error::TooEarly))));

    c.oracle.set(&btc, &120, &1_000_650);
    assert!(c.seal.settle(&0, &UP, &s));
    assert_eq!(c.seal.try_settle(&0, &UP, &s), Err(Ok(e(Error::AlreadySettled))));
}

#[test]
fn stale_or_missing_price_rejected() {
    let c = setup();
    let btc = symbol_short!("BTC");
    let s = salt(&c.env, 3);
    let commit = c.seal.seal_of(&UP, &s);
    assert_eq!(c.seal.try_seal(&btc, &commit, &600), Err(Ok(e(Error::NoPrice))));
    c.oracle.set(&btc, &100, &990_000); // 10_000 s old, max_age is 600
    assert_eq!(c.seal.try_seal(&btc, &commit, &600), Err(Ok(e(Error::StalePrice))));
}

#[test]
fn horizon_limits_and_direction_checked() {
    let c = setup();
    let btc = symbol_short!("BTC");
    c.oracle.set(&btc, &100, &1_000_000);
    let s = salt(&c.env, 4);
    let commit = c.seal.seal_of(&UP, &s);
    assert_eq!(c.seal.try_seal(&btc, &commit, &10), Err(Ok(e(Error::BadHorizon))));
    c.seal.seal(&btc, &commit, &600);
    c.env.ledger().set_timestamp(1_000_700);
    c.oracle.set(&btc, &100, &1_000_650);
    assert_eq!(c.seal.try_settle(&0, &3, &s), Err(Ok(e(Error::BadDirection))));
    // Flat price counts as a loss for UP.
    assert!(!c.seal.settle(&0, &UP, &s));
}

#[test]
fn seal_hash_vector() {
    // Shared test vector with the JS client (server/src/seal.js).
    let env = Env::default();
    let s = BytesN::from_array(&env, &[7u8; 32]);
    let h = seal_hash(&env, UP, &s);
    let hex: std::string::String = h.to_array().iter().map(|b| std::format!("{:02x}", b)).collect();
    std::println!("VECTOR {}", hex);
    assert_eq!(hex, "07862555ddf19e3e66265f864fbad860ac9c7f904c77b1fe29710e6ebe0b1f7c");
}
