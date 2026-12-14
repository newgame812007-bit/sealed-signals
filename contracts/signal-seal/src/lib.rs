#![no_std]
//! # SignalSeal
//!
//! A tamper-proof track record for paid trading signals, built for AI agents.
//!
//! 1. Before a signal is sold, the seller seals `sha256(salt || direction)`
//!    on-chain. At that moment the contract itself reads the **entry price
//!    from a SEP-40 oracle** (e.g. Reflector) — the seller cannot pick it.
//! 2. Buyers (usually agents paying per call over x402) receive the plain
//!    direction and the salt, so they can verify the seal immediately.
//! 3. After the horizon, **anyone holding the salt** — seller or buyer —
//!    can call `settle`. The contract reads the exit price from the same
//!    oracle and records WIN or LOSS. Nobody can edit history or hide losses.

mod oracle;
#[cfg(test)]
mod test;

pub use oracle::{Asset, OracleClient, PriceData};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Bytes, BytesN, Env, Symbol,
};

pub const UP: u32 = 1;
pub const DOWN: u32 = 2;

const DAY_LEDGERS: u32 = 17_280;
const BUMP: u32 = 60 * DAY_LEDGERS;
const THRESHOLD: u32 = BUMP - DAY_LEDGERS;
const MIN_HORIZON: u64 = 60;
const MAX_HORIZON: u64 = 30 * 24 * 3600;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    TooEarly = 2,
    BadReveal = 3,
    AlreadySettled = 4,
    BadDirection = 5,
    NoPrice = 6,
    StalePrice = 7,
    BadHorizon = 8,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Oracle,
    MaxAge,
    Count,
    Stats,
    Signal(u32),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Signal {
    pub asset: Symbol,
    pub commitment: BytesN<32>,
    pub created: u64,
    pub horizon: u64,
    /// Oracle price read by the contract when the signal was sealed.
    pub entry: i128,
    pub settled: bool,
    pub direction: u32,
    pub exit: i128,
    pub win: bool,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Stats {
    pub signals: u32,
    pub settled: u32,
    pub wins: u32,
    pub losses: u32,
}

#[contractevent]
pub struct Sealed {
    #[topic]
    pub asset: Symbol,
    pub id: u32,
    pub commitment: BytesN<32>,
    pub entry: i128,
    pub horizon: u64,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub asset: Symbol,
    pub id: u32,
    pub direction: u32,
    pub entry: i128,
    pub exit: i128,
    pub win: bool,
}

/// sha256(salt(32 bytes) || direction(u32 big-endian))
pub fn seal_hash(env: &Env, direction: u32, salt: &BytesN<32>) -> BytesN<32> {
    let mut b = Bytes::from_array(env, &salt.to_array());
    b.extend_from_array(&direction.to_be_bytes());
    env.crypto().sha256(&b).into()
}

fn fresh_price(env: &Env, asset: &Symbol) -> PriceData {
    let oracle: Address = env.storage().instance().get(&Key::Oracle).unwrap();
    let max_age: u64 = env.storage().instance().get(&Key::MaxAge).unwrap();
    let client = OracleClient::new(env, &oracle);
    let p = client
        .lastprice(&Asset::Other(asset.clone()))
        .unwrap_or_else(|| panic_with_error!(env, Error::NoPrice));
    let now = env.ledger().timestamp();
    if p.price <= 0 || now.saturating_sub(p.timestamp) > max_age {
        panic_with_error!(env, Error::StalePrice);
    }
    p
}

#[contract]
pub struct SignalSeal;

#[contractimpl]
impl SignalSeal {
    /// `oracle`: a SEP-40 price feed (Reflector "external CEX/DEX" feed for BTC, ETH…).
    /// `max_age`: how old (seconds) an oracle price may be and still be used.
    pub fn __constructor(env: Env, admin: Address, oracle: Address, max_age: u64) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Oracle, &oracle);
        s.set(&Key::MaxAge, &max_age);
        s.set(&Key::Count, &0u32);
        s.set(&Key::Stats, &Stats::default());
    }

    /// Seal a signal before selling it. Only the seller (admin) can seal.
    /// The entry price is read from the oracle here, not supplied by the seller.
    pub fn seal(env: Env, asset: Symbol, commitment: BytesN<32>, horizon: u64) -> u32 {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        if !(MIN_HORIZON..=MAX_HORIZON).contains(&horizon) {
            panic_with_error!(&env, Error::BadHorizon);
        }
        let entry = fresh_price(&env, &asset).price;

        let id: u32 = env.storage().instance().get(&Key::Count).unwrap();
        let sig = Signal {
            asset: asset.clone(),
            commitment: commitment.clone(),
            created: env.ledger().timestamp(),
            horizon,
            entry,
            settled: false,
            direction: 0,
            exit: 0,
            win: false,
        };
        let key = Key::Signal(id);
        env.storage().persistent().set(&key, &sig);
        env.storage().persistent().extend_ttl(&key, THRESHOLD, BUMP);

        let mut st: Stats = env.storage().instance().get(&Key::Stats).unwrap();
        st.signals += 1;
        env.storage().instance().set(&Key::Stats, &st);
        env.storage().instance().set(&Key::Count, &(id + 1));
        env.storage().instance().extend_ttl(THRESHOLD, BUMP);

        Sealed { asset, id, commitment, entry, horizon }.publish(&env);
        id
    }

    /// Reveal and settle. Callable by anyone who knows the salt (seller or any buyer).
    pub fn settle(env: Env, id: u32, direction: u32, salt: BytesN<32>) -> bool {
        let key = Key::Signal(id);
        let mut sig: Signal = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(&env, Error::NotFound));
        if sig.settled {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        if direction != UP && direction != DOWN {
            panic_with_error!(&env, Error::BadDirection);
        }
        let due = sig.created + sig.horizon;
        if env.ledger().timestamp() < due {
            panic_with_error!(&env, Error::TooEarly);
        }
        if seal_hash(&env, direction, &salt) != sig.commitment {
            panic_with_error!(&env, Error::BadReveal);
        }
        let p = fresh_price(&env, &sig.asset);
        // The exit price must have been observed after the horizon ended.
        if p.timestamp < due {
            panic_with_error!(&env, Error::TooEarly);
        }
        let win = if direction == UP { p.price > sig.entry } else { p.price < sig.entry };

        sig.settled = true;
        sig.direction = direction;
        sig.exit = p.price;
        sig.win = win;
        env.storage().persistent().set(&key, &sig);
        env.storage().persistent().extend_ttl(&key, THRESHOLD, BUMP);

        let mut st: Stats = env.storage().instance().get(&Key::Stats).unwrap();
        st.settled += 1;
        if win {
            st.wins += 1;
        } else {
            st.losses += 1;
        }
        env.storage().instance().set(&Key::Stats, &st);
        env.storage().instance().extend_ttl(THRESHOLD, BUMP);

        Settled { asset: sig.asset, id, direction, entry: sig.entry, exit: p.price, win }.publish(&env);
        win
    }

    pub fn signal(env: Env, id: u32) -> Signal {
        env.storage()
            .persistent()
            .get(&Key::Signal(id))
            .unwrap_or_else(|| panic_with_error!(&env, Error::NotFound))
    }

    pub fn stats(env: Env) -> Stats {
        env.storage().instance().get(&Key::Stats).unwrap()
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap()
    }

    pub fn oracle(env: Env) -> Address {
        env.storage().instance().get(&Key::Oracle).unwrap()
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    /// Helper so clients can check their hashing matches the contract's.
    pub fn seal_of(env: Env, direction: u32, salt: BytesN<32>) -> BytesN<32> {
        seal_hash(&env, direction, &salt)
    }
}
