// Thin helpers around the SignalSeal Soroban contract.
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";

export const server = () => new rpc.Server(config.rpcUrl);

/** Wall-clock time taken from the network, not the local PC (whose clock may be off). */
export async function networkNow() {
  const r = await fetch(`${config.horizonUrl}/ledgers?order=desc&limit=1`);
  const j = await r.json();
  return Math.floor(Date.parse(j._embedded.records[0].closed_at) / 1000);
}

async function builder(sourcePublic) {
  const acct = await server().getAccount(sourcePublic);
  const now = await networkNow();
  return new TransactionBuilder(acct, {
    fee: BASE_FEE,
    networkPassphrase: config.passphrase,
    timebounds: { minTime: 0, maxTime: now + 180 },
  });
}

async function submit(tx, keypair) {
  const s = server();
  const prepared = await s.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await s.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  for (let i = 0; i < 40; i++) {
    const got = await s.getTransaction(sent.hash);
    if (got.status === "SUCCESS") {
      return { hash: sent.hash, value: got.returnValue ? scValToNative(got.returnValue) : undefined };
    }
    if (got.status === "FAILED") throw new Error(`tx ${sent.hash} failed`);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`tx ${sent.hash} not confirmed in time`);
}

export async function invoke(keypair, method, args, contractId = config.contractId) {
  const b = await builder(keypair.publicKey());
  const tx = b.addOperation(new Contract(contractId).call(method, ...args)).build();
  return submit(tx, keypair);
}

/** Read-only call via simulation (no fees, no signature). */
export async function read(method, args = [], contractId = config.contractId) {
  const src = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: config.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}

const sym = (s) => nativeToScVal(s, { type: "symbol" });
const u32 = (n) => nativeToScVal(n, { type: "u32" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const bytes = (b) => xdr.ScVal.scvBytes(Buffer.from(b));

export async function sealOnChain(keypair, asset, commitment, horizon) {
  const { hash, value } = await invoke(keypair, "seal", [sym(asset), bytes(commitment), u64(horizon)]);
  return { id: Number(value), tx: hash };
}

export async function settleOnChain(keypair, id, direction, salt) {
  const { hash, value } = await invoke(keypair, "settle", [u32(id), u32(direction), bytes(salt)]);
  return { win: Boolean(value), tx: hash };
}

export function normalizeSignal(s) {
  return {
    asset: String(s.asset),
    commitment: Buffer.from(s.commitment).toString("hex"),
    created: Number(s.created),
    horizon: Number(s.horizon),
    entry: s.entry.toString(),
    settled: Boolean(s.settled),
    direction: Number(s.direction),
    exit: s.exit.toString(),
    win: Boolean(s.win),
  };
}

export const readSignal = async (id) => normalizeSignal(await read("signal", [u32(id)]));
export const readCount = async () => Number(await read("count"));
export async function readStats() {
  const s = await read("stats");
  return { signals: Number(s.signals), settled: Number(s.settled), wins: Number(s.wins), losses: Number(s.losses) };
}

/** Upload wasm and deploy with constructor(admin, oracle, max_age). */
export async function deploy(keypair, wasm, oracleId, maxAge) {
  let b = await builder(keypair.publicKey());
  const up = await submit(b.addOperation(Operation.uploadContractWasm({ wasm })).build(), keypair);
  const wasmHash = Buffer.from(up.value);
  b = await builder(keypair.publicKey());
  const op = Operation.createCustomContract({
    address: new Address(keypair.publicKey()),
    wasmHash,
    salt: randomBytes(32),
    constructorArgs: [
      new Address(keypair.publicKey()).toScVal(),
      new Address(oracleId).toScVal(),
      u64(maxAge),
    ],
  });
  const res = await submit(b.addOperation(op).build(), keypair);
  return { contractId: String(res.value), tx: res.hash };
}

/** Ask a SEP-40 oracle for an asset's last price (used to pick/verify the feed). */
export async function probeOracle(oracleId, asset) {
  const assetVal = xdr.ScVal.scvVec([sym("Other"), sym(asset)]);
  const p = await read("lastprice", [assetVal], oracleId);
  if (!p) return null;
  const decimals = Number(await read("decimals", [], oracleId));
  return { price: BigInt(p.price), timestamp: Number(p.timestamp), decimals };
}

export const explorerTx = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const explorerContract = (c) => `https://stellar.expert/explorer/testnet/contract/${c}`;
