import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, Networks, Operation, SorobanDataBuilder, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { lowerFee } from "../src/agent.js";

test("payment tx is rebuilt with a 1-stroop fee, keeping its Soroban data", () => {
  const src = new Account(Keypair.random().publicKey(), "1");
  const tx = new TransactionBuilder(src, { fee: "50000", networkPassphrase: Networks.TESTNET })
    .setSorobanData(new SorobanDataBuilder().setResourceFee(1234).build())
    .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
    .setTimeout(60)
    .build();
  const payload = { x402Version: 2, payload: { transaction: tx.toXDR() } };
  const out = lowerFee(payload);
  const rebuilt = new Transaction(out.payload.transaction, Networks.TESTNET);
  assert.equal(rebuilt.toEnvelope().v1.tx.ext.sorobanData.resourceFee.toString(), "1234");
  assert.ok(Number(rebuilt.fee) < 50000);
});

test("non-Soroban payloads pass through untouched", () => {
  const p = { payload: {} };
  assert.equal(lowerFee(p), p);
});
