// Paid signal API for agents: GET /signal/:asset costs a few cents of USDC,
// paid per call with x402 on Stellar. Track record endpoints are free.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { paymentMiddlewareFromConfig } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { config } from "./config.js";
import { Seller, receipt } from "./seller.js";
import * as chain from "./chain.js";
import { dirName } from "./seal.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ seller, paywall = true, chainApi = chain, facilitator, payTo: payToOpt } = {}) {
  const app = express();
  const payTo = payToOpt || config.payTo || (config.sellerSecret ? Keypair.fromSecret(config.sellerSecret).publicKey() : "");

  app.get("/health", (_req, res) => res.json({ ok: true }));

  app.get("/api/info", (_req, res) =>
    res.json({
      network: config.network,
      contract: config.contractId || null,
      price: config.price,
      assets: config.assets,
      horizonSeconds: config.horizon,
      payTo,
      paidEndpoint: "/signal/:asset",
    }),
  );

  // Public, free: the on-chain track record. Directions stay hidden until settled.
  app.get("/api/track", async (_req, res) => {
    if (!config.contractId) return res.json({ contract: null, stats: null, signals: [] });
    try {
      const [stats, count] = await Promise.all([chainApi.readStats(), chainApi.readCount()]);
      const ids = Array.from({ length: Math.min(count, 25) }, (_, i) => count - 1 - i);
      const signals = await Promise.all(
        ids.map(async (id) => {
          const s = await chainApi.readSignal(id);
          return { id, ...s, direction: s.settled ? dirName(s.direction) : "sealed" };
        }),
      );
      res.json({ contract: config.contractId, stats, signals });
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  if (paywall) {
    if (!payTo) throw new Error("Set SELLER_SECRET or PAY_TO so payments have a destination");
    app.use(
      paymentMiddlewareFromConfig(
        {
          "GET /signal/:asset": {
            accepts: { scheme: "exact", price: config.price, network: config.network, payTo },
            description: "One sealed trading signal (direction + reveal salt)",
          },
        },
        facilitator ?? new HTTPFacilitatorClient({ url: config.facilitatorUrl }),
        [{ network: config.network, server: new ExactStellarScheme() }],
      ),
    );
  }

  app.get("/signal/:asset", async (req, res) => {
    const asset = String(req.params.asset).toUpperCase();
    if (!config.assets.includes(asset)) return res.status(404).json({ error: `asset not offered: ${asset}` });
    try {
      res.json(receipt(await seller.issue(asset)));
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.use(express.static(path.join(here, "..", "public")));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const seller = new Seller();
  const app = createApp({ seller });
  app.listen(config.port, () => {
    console.log(`Sealed Signals API on http://localhost:${config.port}`);
    console.log(`  paid:   GET /signal/{${config.assets.join(",")}}  (${config.price} USDC via x402, ${config.network})`);
    console.log(`  free:   GET /api/track   dashboard: /`);
    console.log(seller.onchain ? `  sealing on contract ${config.contractId}` : "  OFFLINE mode: signals are NOT sealed on-chain (set CONTRACT_ID + SELLER_SECRET)");
  });
  const tick = () => seller.settleDue().then((d) => d.forEach((s) => console.log(`settled #${s.id} ${s.asset} ${s.direction} → ${s.win ? "WIN" : "LOSS"}`)));
  setInterval(() => tick().catch((e) => console.warn("settle loop:", e.message)), 60_000);
}
