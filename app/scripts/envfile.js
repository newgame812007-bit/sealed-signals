// Update KEY=value lines in .env without printing secrets.
import fs from "node:fs";

export const ENV_PATH = new URL("../.env", import.meta.url);

export function readEnv() {
  return fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
}

export function setEnv(updates) {
  let text = readEnv();
  for (const [k, v] of Object.entries(updates)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, "m");
    text = re.test(text) ? text.replace(re, line) : `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
    process.env[k] = String(v);
  }
  fs.writeFileSync(ENV_PATH, text);
}
