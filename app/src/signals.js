// DEMO signal only: daily close vs 20-day simple moving average.
// This is deliberately simple and public. Plug your own model in by
// replacing `computeSignal` — the payment and sealing layers don't care.
const KLINES = "https://data-api.binance.vision/api/v3/klines";

export function computeSignal(closes) {
  if (!Array.isArray(closes) || closes.length < 20) {
    throw new Error("need at least 20 closes");
  }
  const last20 = closes.slice(-20);
  const sma = last20.reduce((a, b) => a + b, 0) / 20;
  const price = closes[closes.length - 1];
  const direction = price >= sma ? "UP" : "DOWN";
  const pct = ((price - sma) / sma) * 100;
  return {
    direction,
    reason: `close ${price.toFixed(2)} is ${Math.abs(pct).toFixed(2)}% ${price >= sma ? "above" : "below"} the 20-day SMA ${sma.toFixed(2)}`,
  };
}

export async function fetchCloses(asset, fetchImpl = fetch) {
  const url = `${KLINES}?symbol=${asset}USDT&interval=1d&limit=21`;
  const r = await fetchImpl(url);
  if (!r.ok) throw new Error(`price feed HTTP ${r.status}`);
  const rows = await r.json();
  return rows.map((k) => Number(k[4]));
}

export async function getSignal(asset, fetchImpl = fetch) {
  return computeSignal(await fetchCloses(asset, fetchImpl));
}
