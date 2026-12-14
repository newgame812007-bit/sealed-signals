// One-time testnet setup: seller + agent wallets, funded by Friendbot,
// with a USDC trustline each. Secrets are written to app/.env only.
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { setEnv } from "./envfile.js";
import { config } from "../src/config.js";
import { networkNow } from "../src/chain.js";

const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const horizon = new Horizon.Server(config.horizonUrl);

async function ensureAccount(kp) {
  try {
    await horizon.loadAccount(kp.publicKey());
  } catch {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
    if (!r.ok) throw new Error(`Friendbot failed for ${kp.publicKey()}: HTTP ${r.status}`);
  }
}

async function ensureTrustline(kp) {
  const acct = await horizon.loadAccount(kp.publicKey());
  if (acct.balances.some((b) => b.asset_code === "USDC" && b.asset_issuer === USDC.getIssuer())) return false;
  const now = await networkNow();
  const tx = new TransactionBuilder(acct, {
    fee: BASE_FEE,
    networkPassphrase: config.passphrase,
    timebounds: { minTime: 0, maxTime: now + 180 },
  })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .build();
  tx.sign(kp);
  await horizon.submitTransaction(tx);
  return true;
}

const seller = config.sellerSecret ? Keypair.fromSecret(config.sellerSecret) : Keypair.random();
const agent = config.agentSecret ? Keypair.fromSecret(config.agentSecret) : Keypair.random();
setEnv({ SELLER_SECRET: seller.secret(), AGENT_SECRET: agent.secret() });

for (const [name, kp] of [["seller", seller], ["agent", agent]]) {
  await ensureAccount(kp);
  const added = await ensureTrustline(kp);
  console.log(`${name.padEnd(6)} ${kp.publicKey()}  funded with test XLM, USDC trustline ${added ? "added" : "ok"}`);
}

console.log(`
Next: give the AGENT some test USDC so it can pay for signals.
  1. Open https://faucet.circle.com
  2. Choose "Stellar" and "Testnet"
  3. Paste the agent address: ${agent.publicKey()}
Secrets were saved in app/.env (never commit or share that file).`);
