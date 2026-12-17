// Zero-setup audit of a deployed SignalSeal contract: no wallet, no keys, no USDC.
// Every check uses only public, on-chain data read through RPC simulation.
import { UP, DOWN } from "./seal.js";

/** The contract the README's testnet links point to. */
export const PUBLISHED_CONTRACT_ID = "CB3L57UQSJEKJ6XC56DJREZGJUPVCZ7NPCH7XKHNL3LORHGIA3Z5DK62";

const big = (v) => BigInt(v);

/**
 * Check a contract's track record for internal consistency.
 * `signals` is the list returned by `signal(id)` for ids 0..count-1, `stats` the value of `stats()`.
 * Returns { ok, problems, summary } and never throws on odd data.
 */
export function auditTrackRecord(stats, signals, nowSeconds) {
  const problems = [];
  let settled = 0;
  let wins = 0;
  let awaiting = 0;
  let sealed = 0;

  signals.forEach((s, id) => {
    if (!s) {
      problems.push(`#${id}: could not be read`);
      return;
    }
    if (big(s.entry) <= 0n) problems.push(`#${id}: entry price ${s.entry} is not positive`);
    const due = Number(s.created) + Number(s.horizon);
    if (!s.settled) {
      if (Number(s.direction) !== 0) problems.push(`#${id}: direction revealed before settlement`);
      if (due <= nowSeconds) awaiting += 1;
      else sealed += 1;
      return;
    }
    settled += 1;
    const dir = Number(s.direction);
    if (dir !== UP && dir !== DOWN) {
      problems.push(`#${id}: settled with invalid direction ${dir}`);
      return;
    }
    const entry = big(s.entry);
    const exit = big(s.exit);
    const expected = dir === UP ? exit > entry : exit < entry;
    if (Boolean(s.win) !== expected) {
      problems.push(`#${id}: recorded ${s.win ? "WIN" : "LOSS"} but entry ${entry} → exit ${exit} for ${dir === UP ? "UP" : "DOWN"}`);
    }
    if (s.win) wins += 1;
  });

  const st = {
    signals: Number(stats.signals),
    settled: Number(stats.settled),
    wins: Number(stats.wins),
    losses: Number(stats.losses),
  };
  if (st.signals !== signals.length) problems.push(`stats.signals=${st.signals} but count()=${signals.length}`);
  if (st.settled !== settled) problems.push(`stats.settled=${st.settled} but ${settled} signals are settled`);
  if (st.wins !== wins) problems.push(`stats.wins=${st.wins} but ${wins} settled signals are wins`);
  if (st.wins + st.losses !== st.settled) problems.push(`wins + losses (${st.wins + st.losses}) != settled (${st.settled})`);

  return {
    ok: problems.length === 0,
    problems,
    summary: { signals: signals.length, settled, wins, losses: settled - wins, awaitingSettle: awaiting, stillSealed: sealed },
  };
}
