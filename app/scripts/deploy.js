// Deploy SignalSeal to testnet, wired to a live SEP-40 oracle (Reflector).
// Writes CONTRACT_ID and ORACLE_ID into app/.env.
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { setEnv } from "./envfile.js";
import { config } from "../src/config.js";
import { deploy, networkNow, probeOracle, explorerContract, explorerTx } from "../src/chain.js";

// Candidate testnet feeds, checked live before use. ORACLE_ID in .env wins.
const CANDIDATES = [
  config.oracleId,
  "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", // Reflector (testnet)
].filter(Boolean);

if (!config.sellerSecret) throw new Error("Run `npm run setup` first (SELLER_SECRET missing)");
const wasmPath = new URL("../../release/signal_seal.wasm", import.meta.url);
if (!fs.existsSync(wasmPath)) throw new Error("release/signal_seal.wasm not found (built by GitHub Actions)");

const now = await networkNow();
let oracle = null;
for (const id of CANDIDATES) {
  const rows = [];
  for (const asset of config.assets) {
    const p = await probeOracle(id, asset).catch((e) => ({ error: e.message }));
    rows.push([asset, p]);
  }
  const ok = rows.every(([, p]) => p && !p.error && now - p.timestamp <= config.oracleMaxAge);
  console.log(`oracle ${id}`);
  for (const [a, p] of rows) {
    if (!p) console.log(`  ${a}: no price`);
    else if (p.error) console.log(`  ${a}: error ${p.error.slice(0, 80)}`);
    else console.log(`  ${a}: ${Number(p.price) / 10 ** p.decimals} (${now - p.timestamp}s old)`);
  }
  if (ok) {
    oracle = id;
    break;
  }
}
if (!oracle) {
  console.error(`\nNo candidate oracle has fresh prices for ${config.assets.join(",")} within ${config.oracleMaxAge}s.`);
  console.error("Set ORACLE_ID in .env to a live SEP-40 testnet feed (see Reflector docs) and run again.");
  process.exit(1);
}

const seller = Keypair.fromSecret(config.sellerSecret);
const { contractId, tx } = await deploy(seller, fs.readFileSync(wasmPath), oracle, config.oracleMaxAge);
setEnv({ CONTRACT_ID: contractId, ORACLE_ID: oracle });
console.log(`\nSignalSeal deployed: ${contractId}\n  ${explorerContract(contractId)}\n  ${explorerTx(tx)}`);
