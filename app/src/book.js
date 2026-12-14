// Seller's private ledger of issued signals. Salts live ONLY here (and with
// paying buyers) until a signal is settled. Keep data/ out of git.
import fs from "node:fs";
import path from "node:path";

export class Book {
  constructor(file) {
    this.file = file;
    this.signals = [];
    if (file && fs.existsSync(file)) this.signals = JSON.parse(fs.readFileSync(file, "utf8")).signals ?? [];
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ signals: this.signals }, null, 2));
  }

  /** Latest signal for this asset that is still inside its horizon. */
  open(asset, now) {
    return this.signals
      .filter((s) => s.asset === asset && !s.settled && s.created + s.horizon > now)
      .at(-1);
  }

  add(sig) {
    this.signals.push(sig);
    this.save();
    return sig;
  }

  due(now) {
    return this.signals.filter((s) => s.onchain && !s.settled && s.created + s.horizon <= now);
  }

  update(id, patch) {
    const s = this.signals.find((x) => x.id === id && x.onchain);
    if (s) Object.assign(s, patch);
    this.save();
    return s;
  }
}
