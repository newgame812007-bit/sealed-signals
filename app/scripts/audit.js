// npm run audit [-- CONTRACT_ID]
// Reads the whole track record of a SignalSeal contract from Stellar testnet and checks it.
// Needs nothing but Node.js and internet: no wallet, no keys, no USDC, no .env.
import { nativeToScVal } from "@stellar/stellar-sdk";
import { read } from "../src/chain.js";
import { auditTrackRecord, PUBLISHED_CONTRACT_ID } from "../src/audit.js";
import { dirName } from "../src/seal.js";

const contractId = process.argv[2] || process.env.CONTRACT_ID || PUBLISHED_CONTRACT_ID;
const u32 = (n) => nativeToScVal(n, { type: "u32" });
const PRICE_DECIMALS = 14; // Reflector testnet feed
const price = (v) => (Number(BigInt(v)) / 10 ** PRICE_DECIMALS).toFixed(2);

console.log(`SignalSeal ${contractId} on Stellar testnet`);
let stats, count;
try {
  [stats, count] = await Promise.all([read("stats", [], contractId), read("count", [], contractId)]);
} catch (e) {
  console.error(`Could not reach the contract through ${process.env.RPC_URL ?? "https://soroban-testnet.stellar.org"}: ${e.message}`);
  process.exit(2);
}
const ids = Array.from({ length: Number(count) }, (_, i) => i);
const signals = await Promise.all(ids.map((id) => read("signal", [u32(id)], contractId).catch(() => null)));

for (const [id, s] of signals.entries()) {
  if (!s) continue;
  const when = new Date(Number(s.created) * 1000).toISOString().slice(0, 16).replace("T", " ");
  const result = s.settled
    ? `${dirName(Number(s.direction)).padEnd(4)} exit ${price(s.exit).padStart(10)}  ${s.win ? "WIN" : "LOSS"}`
    : "sealed (direction still hidden)";
  console.log(`#${String(id).padStart(3)} ${String(s.asset).padEnd(4)} ${when}Z entry ${price(s.entry).padStart(10)}  ${result}`);
}

const report = auditTrackRecord(stats, signals, Math.floor(Date.now() / 1000));
const r = report.summary;
console.log(
  `\n${r.signals} signals: ${r.settled} settled (${r.wins} WIN / ${r.losses} LOSS), ` +
    `${r.stillSealed} still sealed, ${r.awaitingSettle} past horizon awaiting settle`,
);
if (report.ok) {
  console.log("Audit passed: on-chain stats match every signal, and every WIN/LOSS matches its entry and exit price.");
} else {
  console.log("Audit FAILED:\n  " + report.problems.join("\n  "));
  process.exitCode = 1;
}
