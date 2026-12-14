// Commitment scheme shared with the SignalSeal contract:
//   seal = sha256(salt(32 bytes) || direction(u32 big-endian))
import { createHash, randomBytes } from "node:crypto";

export const UP = 1;
export const DOWN = 2;
export const DIRECTIONS = { UP, DOWN };

export function dirCode(direction) {
  const code = DIRECTIONS[String(direction).toUpperCase()];
  if (!code) throw new Error(`unknown direction: ${direction}`);
  return code;
}

export function dirName(code) {
  return code === UP ? "UP" : code === DOWN ? "DOWN" : "?";
}

export function newSalt() {
  return randomBytes(32);
}

export function sealHash(direction, salt) {
  const code = typeof direction === "number" ? direction : dirCode(direction);
  const s = Buffer.isBuffer(salt) ? salt : Buffer.from(salt, "hex");
  if (s.length !== 32) throw new Error("salt must be 32 bytes");
  const d = Buffer.alloc(4);
  d.writeUInt32BE(code);
  return createHash("sha256").update(Buffer.concat([s, d])).digest();
}

/** Verify that a revealed (direction, salt) matches a commitment (hex or Buffer). */
export function verifySeal(direction, salt, commitment) {
  const c = Buffer.isBuffer(commitment) ? commitment : Buffer.from(commitment, "hex");
  return sealHash(direction, salt).equals(c);
}
