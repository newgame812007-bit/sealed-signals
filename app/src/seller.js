import { Keypair } from "@stellar/stellar-sdk";
import { config } from "./config.js";
import { Book } from "./book.js";
import { dirCode, newSalt, sealHash } from "./seal.js";
import { getSignal as demoSignal } from "./signals.js";
import * as chain from "./chain.js";

/**
 * Issues sealed signals. One signal per asset is reused until its horizon
 * ends, so every buyer in that window gets the same sealed call and the
 * public track record has exactly one entry per call.
 */
export class Seller {
  constructor({ book, getSignal = demoSignal, chainApi = chain, now, keypair, horizon } = {}) {
    this.book = book ?? new Book(config.bookPath);
    this.getSignal = getSignal;
    this.chain = chainApi;
    this.keypair = keypair ?? (config.sellerSecret ? Keypair.fromSecret(config.sellerSecret) : null);
    this.onchain = Boolean(this.keypair && config.contractId) && chainApi !== null;
    this.now = now ?? (async () => (this.onchain ? this.chain.networkNow() : Math.floor(Date.now() / 1000)));
    this.horizon = horizon ?? config.horizon;
    this.locks = new Map();
  }

  async issue(asset) {
    // serialize per asset so concurrent buyers don't seal twice
    const prev = this.locks.get(asset) ?? Promise.resolve();
    const run = prev.then(() => this.#issue(asset));
    this.locks.set(asset, run.catch(() => {}));
    return run;
  }

  async #issue(asset) {
    const now = await this.now();
    const open = this.book.open(asset, now);
    if (open) return open;

    const { direction, reason } = await this.getSignal(asset);
    const salt = newSalt();
    const commitment = sealHash(dirCode(direction), salt);
    let id = this.book.signals.filter((s) => !s.onchain).length;
    let tx = null;
    if (this.onchain) {
      ({ id, tx } = await this.chain.sealOnChain(this.keypair, asset, commitment, this.horizon));
    }
    return this.book.add({
      id,
      asset,
      direction,
      reason,
      salt: salt.toString("hex"),
      commitment: commitment.toString("hex"),
      created: now,
      horizon: this.horizon,
      onchain: this.onchain,
      sealTx: tx,
      settled: false,
    });
  }

  /** Reveal every signal whose horizon has passed. Safe to call repeatedly. */
  async settleDue() {
    if (!this.onchain) return [];
    const done = [];
    for (const s of this.book.due(await this.now())) {
      try {
        const { win, tx } = await this.chain.settleOnChain(this.keypair, s.id, dirCode(s.direction), Buffer.from(s.salt, "hex"));
        done.push(this.book.update(s.id, { settled: true, win, settleTx: tx }));
      } catch (e) {
        // A buyer may have settled it first, or the oracle hasn't ticked past the horizon yet.
        const onchain = await this.chain.readSignal(s.id).catch(() => null);
        if (onchain?.settled) done.push(this.book.update(s.id, { settled: true, win: onchain.win }));
        else console.warn(`settle #${s.id} later: ${e.message}`);
      }
    }
    return done;
  }
}

/** What a paying buyer receives. */
export function receipt(sig) {
  return {
    asset: sig.asset,
    direction: sig.direction,
    reason: sig.reason,
    signalId: sig.id,
    sealedOnChain: sig.onchain,
    commitment: sig.commitment,
    salt: sig.salt,
    sealedAt: sig.created,
    settleAfter: sig.created + sig.horizon,
    contract: config.contractId || null,
    sealTx: sig.sealTx ? chain.explorerTx(sig.sealTx) : null,
    verify: "sha256(salt || u32_be(direction: UP=1, DOWN=2)) must equal the commitment stored on-chain for signalId",
    disclaimer: "Demo signal (close vs 20-day SMA). Not financial advice.",
  };
}
