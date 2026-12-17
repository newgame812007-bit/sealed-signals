// A buyer agent: pays per signal with x402 (USDC on Stellar), then checks the
// seal on-chain before trusting the answer. With --settle it waits for the
// horizon and settles the signal itself, so the seller cannot hide a loss.
//
//   node src/agent.js BTC ETH            buy, verify
//   node src/agent.js BTC --settle       buy, verify, wait, settle
import { Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { x402Client, x402HTTPClient } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { config } from "./config.js";
import * as chain from "./chain.js";
import { dirCode, verifySeal } from "./seal.js";

const usd = (s) => Number(String(s).replace(/[^0-9.]/g, ""));

export function makePayer(secret = config.agentSecret) {
  const signer = createEd25519Signer(secret, config.network);
  const client = new x402Client().register("stellar:*", new ExactStellarScheme(signer, { url: config.rpcUrl }));
  return { client, http: new x402HTTPClient(client) };
}

/** Rebuild with a 1-stroop fee (the public testnet facilitator sponsors fees and rejects higher ones). */
export function lowerFee(payload) {
  const xdrTx = payload?.payload?.transaction;
  if (!xdrTx) return payload;
  const tx = new Transaction(xdrTx, config.passphrase);
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") return payload;
  const ext = env.v1.tx.ext;
  if (ext?.type !== "sorobanData") return payload;
  const rebuilt = TransactionBuilder.cloneFrom(tx, {
    fee: "1",
    sorobanData: ext.sorobanData,
    networkPassphrase: config.passphrase,
  }).build();
  payload.payload.transaction = rebuilt.toXDR();
  return payload;
}

export async function buySignal(asset, payer = makePayer()) {
  const url = `${config.apiUrl}/signal/${asset}`;
  const first = await fetch(url);
  if (first.status !== 402) {
    if (first.ok) return { data: await first.json(), paid: null };
    throw new Error(`${url} → HTTP ${first.status}`);
  }
  const body = await first.json().catch(() => undefined);
  const required = payer.http.getPaymentRequiredResponse((h) => first.headers.get(h), body);
  const payload = lowerFee(await payer.client.createPaymentPayload(required));
  const res = await fetch(url, { headers: payer.http.encodePaymentSignatureHeader(payload) });
  if (!res.ok) throw new Error(`payment rejected: HTTP ${res.status} ${await res.text()}`);
  let settlement = null;
  try {
    settlement = payer.http.getPaymentSettleResponse((h) => res.headers.get(h));
  } catch {}
  return { data: await res.json(), paid: settlement };
}

/** Trust nothing the seller says: recompute the seal and compare with the chain. */
export async function verify(receipt, chainApi = chain) {
  const local = verifySeal(dirCode(receipt.direction), receipt.salt, receipt.commitment);
  if (!receipt.sealedOnChain) return { ok: false, local, onchain: false, why: "seller is not sealing on-chain" };
  const s = await chainApi.readSignal(receipt.signalId);
  const onchain = s.commitment === receipt.commitment;
  return { ok: local && onchain, local, onchain, entry: s.entry, settled: s.settled };
}

async function main() {
  const args = process.argv.slice(2);
  const settle = args.includes("--settle");
  const assets = args.filter((a) => !a.startsWith("--")).map((a) => a.toUpperCase());
  if (!assets.length) assets.push("BTC");
  if (!config.agentSecret) throw new Error("Set AGENT_SECRET in .env (run: npm run setup)");

  const info = await (await fetch(`${config.apiUrl}/api/info`)).json();
  const price = usd(info.price);
  let spent = 0;
  const payer = makePayer();
  const bought = [];
  console.log(`agent ${Keypair.fromSecret(config.agentSecret).publicKey().slice(0, 8)}… budget $${config.agentBudgetUsd}, price $${price}/signal`);

  for (const asset of assets) {
    if (spent + price > config.agentBudgetUsd + 1e-9) {
      console.log(`skip ${asset}: budget reached`);
      continue;
    }
    const { data, paid } = await buySignal(asset, payer);
    spent += price;
    const v = await verify(data);
    console.log(`\n${asset}: ${data.direction}  (${data.reason})`);
    console.log(`  paid ${info.price} USDC${paid?.transaction ? `  tx ${chain.explorerTx(paid.transaction)}` : ""}`);
    console.log(`  seal #${data.signalId} ${v.ok ? "VERIFIED on-chain" : "NOT verified"}${v.entry ? `, entry price ${v.entry}` : ""}`);
    if (!v.ok) console.log(`  warning: ${v.why ?? "commitment mismatch"} — do not act on this signal`);
    else bought.push(data);
  }

  if (settle) {
    for (const s of bought) {
      // The oracle ticks every ~5 min, so give it time to pass the horizon.
      const wait = s.settleAfter - (await chain.networkNow()) + 330;
      if (wait > 0) {
        console.log(`\nwaiting ${wait}s to settle #${s.signalId}…`);
        await new Promise((r) => setTimeout(r, wait * 1000));
      }
      const onchain = await chain.readSignal(s.signalId);
      if (onchain.settled) {
        console.log(`#${s.signalId} already settled by seller: ${onchain.win ? "WIN" : "LOSS"}`);
        continue;
      }
      const kp = Keypair.fromSecret(config.agentSecret);
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await chain.settleOnChain(kp, s.signalId, dirCode(s.direction), Buffer.from(s.salt, "hex"));
          console.log(`#${s.signalId} settled by the AGENT: ${r.win ? "WIN" : "LOSS"}  ${chain.explorerTx(r.tx)}`);
          break;
        } catch (e) {
          const again = await chain.readSignal(s.signalId).catch(() => null);
          if (again?.settled) {
            console.log(`#${s.signalId} already settled by seller: ${again.win ? "WIN" : "LOSS"}`);
            break;
          }
          // Error #2 = TooEarly: the oracle price is not past the horizon yet.
          if (attempt >= 10 || !String(e.message).includes("#2")) {
            console.log(`#${s.signalId} not settled by the agent (${e.message}); the seller's settle loop will finish it`);
            break;
          }
          console.log(`#${s.signalId}: oracle not past horizon yet, retrying in 60s`);
          await new Promise((r) => setTimeout(r, 60_000));
        }
      }
    }
  }
  console.log(`\nspent $${spent.toFixed(2)} of $${config.agentBudgetUsd}`);
}

if (process.argv[1]?.endsWith("agent.js")) {
  main().catch((e) => {
    console.error("agent error:", e.message);
    process.exit(1);
  });
}
