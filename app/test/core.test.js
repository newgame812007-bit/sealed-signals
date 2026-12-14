import { test } from "node:test";
import assert from "node:assert/strict";
import { sealHash, verifySeal, UP, DOWN } from "../src/seal.js";
import { computeSignal } from "../src/signals.js";
import { Book } from "../src/book.js";
import { Seller, receipt } from "../src/seller.js";
import { verify } from "../src/agent.js";

test("seal hash matches the Soroban contract test vector", () => {
  const salt = Buffer.alloc(32, 7);
  assert.equal(sealHash(UP, salt).toString("hex"), "07862555ddf19e3e66265f864fbad860ac9c7f904c77b1fe29710e6ebe0b1f7c");
  assert.ok(verifySeal("UP", salt, sealHash(UP, salt)));
  assert.ok(!verifySeal("DOWN", salt, sealHash(UP, salt)));
});

test("demo signal: close vs 20-day SMA", () => {
  const up = Array.from({ length: 21 }, (_, i) => 100 + i);
  const down = Array.from({ length: 21 }, (_, i) => 200 - i);
  assert.equal(computeSignal(up).direction, "UP");
  assert.equal(computeSignal(down).direction, "DOWN");
  assert.throws(() => computeSignal([1, 2, 3]));
});

function fakeChain() {
  const sealed = [];
  return {
    sealed,
    sealOnChain: async (_kp, asset, commitment, horizon) => {
      sealed.push({ asset, commitment: Buffer.from(commitment).toString("hex"), horizon, settled: false, win: false, entry: "100" });
      return { id: sealed.length - 1, tx: `tx${sealed.length}` };
    },
    settleOnChain: async (_kp, id) => {
      sealed[id].settled = true;
      sealed[id].win = true;
      return { win: true, tx: `settle${id}` };
    },
    readSignal: async (id) => ({ ...sealed[id] }),
  };
}

function makeSeller(clock, chainApi = fakeChain()) {
  const s = new Seller({
    book: new Book(null),
    chainApi,
    keypair: { publicKey: () => "GTEST" },
    getSignal: async () => ({ direction: "UP", reason: "test" }),
    now: async () => clock.t,
    horizon: 600,
  });
  s.onchain = true;
  return { s, chainApi };
}

test("one sealed signal per asset per horizon, reused for every buyer", async () => {
  const clock = { t: 1000 };
  const { s, chainApi } = makeSeller(clock);
  const [a, b] = await Promise.all([s.issue("BTC"), s.issue("BTC")]);
  assert.equal(a.id, b.id);
  assert.equal(chainApi.sealed.length, 1);
  await s.issue("ETH");
  assert.equal(chainApi.sealed.length, 2);
  clock.t = 1700;
  const c = await s.issue("BTC");
  assert.notEqual(c.id, a.id);
});

test("buyer verification: matches chain, detects a swapped direction", async () => {
  const clock = { t: 1000 };
  const { s, chainApi } = makeSeller(clock);
  const r = receipt(await s.issue("BTC"));
  assert.equal((await verify(r, chainApi)).ok, true);
  const lie = { ...r, direction: "DOWN" };
  assert.equal((await verify(lie, chainApi)).ok, false);
});

test("seller settles due signals once", async () => {
  const clock = { t: 1000 };
  const { s } = makeSeller(clock);
  await s.issue("BTC");
  assert.equal((await s.settleDue()).length, 0);
  clock.t = 1601;
  const done = await s.settleDue();
  assert.equal(done.length, 1);
  assert.equal(done[0].win, true);
  assert.equal((await s.settleDue()).length, 0);
});
