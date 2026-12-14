import "dotenv/config";
import { Networks } from "@stellar/stellar-sdk";

const env = process.env;
const testnet = (env.NETWORK ?? "stellar:testnet") === "stellar:testnet";

export const config = {
  network: env.NETWORK ?? "stellar:testnet",
  passphrase: testnet ? Networks.TESTNET : Networks.PUBLIC,
  rpcUrl: env.RPC_URL ?? "https://soroban-testnet.stellar.org",
  horizonUrl: env.HORIZON_URL ?? "https://horizon-testnet.stellar.org",
  facilitatorUrl: env.FACILITATOR_URL ?? "https://www.x402.org/facilitator",

  // Seller (signal provider)
  sellerSecret: env.SELLER_SECRET ?? "",
  payTo: env.PAY_TO ?? "",
  contractId: env.CONTRACT_ID ?? "",
  price: env.PRICE ?? "$0.01",
  assets: (env.ASSETS ?? "BTC,ETH").split(",").map((s) => s.trim().toUpperCase()),
  horizon: Number(env.SIGNAL_HORIZON_SECONDS ?? 3600),
  port: Number(env.PORT ?? 4021),
  bookPath: env.BOOK_PATH ?? "data/book.json",

  // Buyer agent
  agentSecret: env.AGENT_SECRET ?? "",
  apiUrl: env.API_URL ?? "http://localhost:4021",
  agentBudgetUsd: Number(env.AGENT_BUDGET_USD ?? 0.05),

  // Oracle used at deploy time
  oracleId: env.ORACLE_ID ?? "",
  oracleMaxAge: Number(env.ORACLE_MAX_AGE ?? 900),
};
