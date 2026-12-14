import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";

test("free endpoints work and unknown assets are refused", async () => {
  const seller = { issue: async (asset) => ({ id: 0, asset, direction: "UP", reason: "t", salt: "00".repeat(32), commitment: "11".repeat(32), created: 1, horizon: 600, onchain: false }) };
  const app = createApp({ seller, paywall: false });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const info = await (await fetch(`${base}/api/info`)).json();
    assert.equal(info.paidEndpoint, "/signal/:asset");
    assert.equal((await fetch(`${base}/signal/DOGE`)).status, 404);
    const r = await (await fetch(`${base}/signal/btc`)).json();
    assert.equal(r.asset, "BTC");
    assert.equal(r.direction, "UP");
  } finally {
    srv.close();
  }
});

test("paid endpoint answers 402 with x402 payment requirements when unpaid", async () => {
  const facilitator = {
    getSupported: async () => ({
      kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet", extra: { areFeesSponsored: true } }],
      extensions: [],
      signers: {},
    }),
    verify: async () => ({ isValid: false, invalidReason: "test" }),
    settle: async () => ({ success: false }),
  };
  const seller = { issue: async () => { throw new Error("must not be reached unpaid"); } };
  const app = createApp({ seller, facilitator, payTo: "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ" });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    await new Promise((r) => setTimeout(r, 200));
    const r = await fetch(`${base}/signal/BTC`, { headers: { accept: "application/json" } });
    assert.equal(r.status, 402);
    const header = r.headers.get("payment-required");
    assert.ok(header, "PAYMENT-REQUIRED header present");
    const req = JSON.parse(Buffer.from(header, "base64").toString());
    const accept = req.accepts[0];
    assert.equal(accept.network, "stellar:testnet");
    assert.equal(accept.scheme, "exact");
    assert.equal(accept.amount, "100000"); // $0.01 in 7-decimal USDC
  } finally {
    srv.close();
  }
});
