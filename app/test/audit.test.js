import { test } from "node:test";
import assert from "node:assert/strict";
import { auditTrackRecord } from "../src/audit.js";
import { UP, DOWN } from "../src/seal.js";

const base = { asset: "BTC", commitment: new Uint8Array(32), created: 1000, horizon: 600, entry: 100n };
const settled = (direction, exit, win) => ({ ...base, settled: true, direction, exit: BigInt(exit), win });
const open = (created = 1000) => ({ ...base, created, settled: false, direction: 0, exit: 0n, win: false });

test("a consistent record passes", () => {
  const signals = [settled(UP, 110, true), settled(DOWN, 120, false), settled(DOWN, 90, true), open(5000)];
  const r = auditTrackRecord({ signals: 4, settled: 3, wins: 2, losses: 1 }, signals, 2000);
  assert.ok(r.ok, r.problems.join("; "));
  assert.deepEqual(r.summary, { signals: 4, settled: 3, wins: 2, losses: 1, awaitingSettle: 0, stillSealed: 1 });
});

test("a WIN that the prices do not support is flagged", () => {
  const r = auditTrackRecord({ signals: 1, settled: 1, wins: 1, losses: 0 }, [settled(UP, 90, true)], 2000);
  assert.ok(!r.ok);
  assert.match(r.problems[0], /recorded WIN/);
});

test("stats that disagree with the signals are flagged", () => {
  const r = auditTrackRecord({ signals: 2, settled: 1, wins: 1, losses: 1 }, [settled(UP, 110, true)], 2000);
  assert.ok(!r.ok);
  assert.ok(r.problems.some((p) => p.includes("stats.signals")));
  assert.ok(r.problems.some((p) => p.includes("wins + losses")));
});

test("an unsettled signal must not reveal its direction", () => {
  const leaked = { ...open(), direction: UP };
  const r = auditTrackRecord({ signals: 1, settled: 0, wins: 0, losses: 0 }, [leaked], 2000);
  assert.ok(!r.ok);
  assert.match(r.problems[0], /revealed before settlement/);
});

test("signals past their horizon are counted as awaiting settle", () => {
  const r = auditTrackRecord({ signals: 2, settled: 0, wins: 0, losses: 0 }, [open(0), open(1900)], 2000);
  assert.ok(r.ok);
  assert.equal(r.summary.awaitingSettle, 1);
  assert.equal(r.summary.stillSealed, 1);
});

test("unreadable signals are reported, not thrown", () => {
  const r = auditTrackRecord({ signals: 1, settled: 0, wins: 0, losses: 0 }, [null], 2000);
  assert.ok(!r.ok);
  assert.match(r.problems[0], /could not be read/);
});
