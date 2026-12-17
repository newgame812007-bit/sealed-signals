# Sealed Signals

**Pay-per-signal market data for AI agents on Stellar, with a track record nobody can edit.**

**Live dashboard:** https://newgame812007-bit.github.io/sealed-signals/ (reads every signal straight from the contract in your browser, with a seal checker) · **Demo video:** https://youtu.be/nQ685Ulu9Xw

Agents pay a few cents of USDC per signal using **x402** on Stellar. Before a signal is sold, its direction is **sealed on-chain** by the `SignalSeal` Soroban contract. The contract reads the **entry price from a SEP-40 oracle** itself, so the seller can't pick it. When the horizon ends, **anyone holding the reveal salt** settles the call against the oracle's exit price: the seller, or any buyer who paid. Wins and losses land on-chain and stay there.

> Built for **Stellar Hacks: Full Orbit**. Everything in this repository was written during the hackathon, starting Dec 14, 2026 (see the commit history).

## The problem

Paid signal groups sell "accuracy" that nobody can check. Screenshots get cropped, losing calls get deleted, and the entry price is whatever the seller says it was. AI agents that buy data have it worse: they can't judge a Telegram channel's reputation at all.

## What it does

| Step | Who | What happens |
|---|---|---|
| 1 | Agent | `GET /signal/BTC` → **402 Payment Required** (x402) |
| 2 | Agent | Signs a USDC `transfer` auth entry. The facilitator settles it on Stellar and pays the fees. |
| 3 | Server | Returns the call (`UP`/`DOWN`), the signal id and a 32-byte **salt** |
| 4 | Agent | Checks `sha256(salt ‖ u32be(direction))` against the commitment stored on-chain, and only acts if it matches |
| 5 | Anyone | After the horizon, calls `settle(id, direction, salt)`. The contract reads the exit price from the oracle and records WIN/LOSS |

Until a call is settled, the public only sees a hash, so paying buyers keep their edge. After that, the record is permanent and public at `GET /api/track` and on the dashboard.

### Why it matters

- **For agents:** a machine-checkable trust signal. Agents pay per call, with no accounts, API keys or subscriptions, and verify every answer before acting on it.
- **For signal sellers:** a provable track record is the product. Honest sellers can finally show one.
- **For Stellar:** it puts **x402 agent payments** (live on Stellar in 2026) together with on-chain **SEP-40 oracle** reads inside a Soroban contract, so agents can buy data *and* audit it on the same network.

## Architecture

```
 AI agent ──x402 (USDC)──▶ Signal API (Express + @x402/express)
    │                          │ seal(asset, sha256(salt‖dir), horizon)
    │                          ▼
    │                   SignalSeal (Soroban) ──lastprice()──▶ Reflector (SEP-40)
    └──── settle(id, dir, salt) ──────────▲  entry at seal, exit at settle
```

- `contracts/signal-seal`: the Soroban contract (Rust, soroban-sdk 30)
  - `seal`: admin only. Stores the commitment and reads the entry price from the oracle.
  - `settle`: anyone with the salt. Rejects a wrong reveal, an early settle, a double settle, or a stale or missing price.
  - `signal`, `stats`, `count` and `seal_of` are read helpers.
- `app/src/server.js`: the paid API. One sealed call per asset per horizon is shared by every buyer in that window.
- `app/src/agent.js`: a budget-capped buyer agent. It pays, verifies the seal, and with `--settle` settles the call itself.
- `app/public/index.html`: a dashboard built only from on-chain data.

The signal model is a **deliberately simple demo** (daily close vs 20-day SMA, via Binance's public market-data API). The point is the payment and verification layer. Swap in any model by replacing `computeSignal`.

## Judge quick check (1 minute, no wallet)

```bash
cd app
npm install
npm run audit
```

`npm run audit` needs only Node.js ≥ 20 and internet: no keys, no USDC, no `.env`. It reads the live
`SignalSeal` contract on testnet through RPC simulation, prints every signal (asset, time, entry price,
revealed direction, exit price, WIN/LOSS) and checks the record end to end:

- `stats()` agrees with the individual signals (count, settled, wins, losses);
- every recorded WIN/LOSS matches its own oracle entry and exit price;
- no unsettled signal has leaked its direction.

It exits non-zero if anything is inconsistent. CI runs it against the live contract on every push
(`audit-testnet` job). Pass another contract id as `npm run audit -- <CONTRACT_ID>`.

## How to run

You need Node.js ≥ 20. To build the contract yourself you also need Rust and `stellar-cli`. CI builds it and publishes `release/signal_seal.wasm`.

```bash
cd app
npm install
npm test                 # unit tests (no network)
npm run setup            # creates seller + agent testnet wallets, Friendbot XLM, USDC trustlines → app/.env
#   then give the AGENT test USDC at https://faucet.circle.com (Stellar, Testnet)
npm run deploy           # deploys SignalSeal wired to a live Reflector feed → CONTRACT_ID in .env
npm start                # paid API + dashboard on http://localhost:4021
npm run agent -- BTC ETH --settle   # in a 2nd terminal: pay, verify, wait, settle
```

On Windows, double-click `1_setup.bat`, then `2_deploy.bat`, `3_start_server.bat` and `4_run_agent.bat` in order.

Contract tests:

```bash
cargo test --manifest-path contracts/signal-seal/Cargo.toml
```

Environment variables are documented in `app/.env.example`. Secrets stay in `app/.env`, which is git-ignored.

## Live on testnet

| What | Link |
|---|---|
| SignalSeal contract | [`CB3L57UQ…3Z5DK62`](https://stellar.expert/explorer/testnet/contract/CB3L57UQSJEKJ6XC56DJREZGJUPVCZ7NPCH7XKHNL3LORHGIA3Z5DK62) (wasm sha256 `3bca96d1…ee595`, built by CI) |
| Oracle (Reflector, SEP-40) | [`CCYOZJCO…MJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Deploy tx | [`1ed8cf4b…44c316`](https://stellar.expert/explorer/testnet/tx/1ed8cf4b20efcab27eabb73cea62602ca6de329acbf0b37e7b03a32d7644c316) |
| x402 payment, agent → seller, 0.01 USDC (BTC signal) | [`ece6d751…a02744`](https://stellar.expert/explorer/testnet/tx/ece6d751f415640c378bd1c8bfaf48639f5eeac58ba39d1e7aecb4341fa02744) |
| x402 payment, agent → seller, 0.01 USDC (ETH signal) | [`fa7de91a…cbebb`](https://stellar.expert/explorer/testnet/tx/fa7de91a9404ac395f29ec7fc8eac94b03316e59a1157802e880448c1dcbbebb) |
| Settle #0 (BTC, DOWN): **WIN**, exit price read from the oracle | [`435c9630…0196`](https://stellar.expert/explorer/testnet/tx/435c9630b5f3eeac7fd80313072c48d12be2ade88492575a2392a9cd351b0196) |
| Settle #1 (ETH, DOWN): **WIN** | [`67409f9a…d02c`](https://stellar.expert/explorer/testnet/tx/67409f9ac2cb9dd30139c3d4bbb97e211b03161357eeb678bd33bbd560f8d02c) |

First end-to-end run (Dec 14, 23:40 UTC+7): the agent paid twice via x402, received sealed calls #0 (BTC) and #1 (ETH), and verified both commitments against the contract before using them. One hour later the seller's settle loop revealed both calls. The contract read the exit prices from Reflector and recorded the results on-chain. These are demo-rule signals on testnet prices; the point is the verifiable pipeline, not the hit rate.

## Honest status

| Part | Status |
|---|---|
| Contract: seal / settle / stats, oracle entry and exit, 7 unit tests | done |
| x402 paywall (Express middleware, public Coinbase testnet facilitator) | done, 402 path unit-tested |
| Buyer agent: pay, verify, settle | done, run on testnet (links above) |
| Dashboard from on-chain data | done |
| Zero-setup audit (`npm run audit`), unit-tested and run by CI against testnet | done |
| Testnet deployment, paid run and on-chain settlement | done, links above |
| Mainnet | not planned for the hackathon |

Things we chose not to do: there is no custom token, no prediction "betting", and no custody of buyer funds. Payments go directly from the agent to the seller through the facilitator.

## Security notes

- The seller can't change a call after sealing, can't choose the entry price, and can't stop a buyer from settling.
- The seller *can* choose not to sell a signal at all, so the stats measure calls that were sealed. Every sealed call counts, whether anyone bought it or not.
- Oracle prices older than `ORACLE_MAX_AGE` are rejected, and a settle needs an oracle price observed after the horizon ended.
- Signals are demo output, **not financial advice**.

## License

MIT
