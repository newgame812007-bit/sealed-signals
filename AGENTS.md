# AGENTS.md

Notes for AI agents and reviewers working in this repository.

## Fastest check (no wallet, no secrets)

```bash
cd app && npm install && npm run audit
```

Reads the deployed `SignalSeal` contract on Stellar testnet and verifies its track record. Exit code 0
means every recorded result is consistent with the oracle prices stored on-chain.

## Tests

```bash
cd app && npm test                                         # JS unit tests, no network
cargo test --manifest-path contracts/signal-seal/Cargo.toml  # Soroban contract tests
```

## Full demo (testnet, needs free test funds)

`npm run setup`, fund the agent with test USDC at https://faucet.circle.com (Stellar, Testnet),
`npm run deploy`, `npm start`, then `npm run agent -- BTC ETH --settle`. Details in README.md.

## Rules

- Secrets live only in `app/.env` (git-ignored). Never commit or print them.
- The signal model is a demo; change `computeSignal` in `app/src/signals.js` to plug in another one.
