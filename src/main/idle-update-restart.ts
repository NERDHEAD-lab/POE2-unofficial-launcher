import fs from "node:fs";
import path from "node:path";

import { app } from "electron";

import { logger } from "./utils/logger";

// NSIS passes --updated for both manual and background installs. Only the
// latter should return to the tray. Never reuse an intent on a normal launch.
const marker = () =>
  path.join(app.getPath("userData"), "idle-update-restart.json");

export function prepareTrayRestart(version: string): boolean {
  try {
    fs.writeFileSync(marker(), JSON.stringify({ version, time: Date.now() }));
    return true;
  } catch (error) {
    logger.warn("[Update] Cannot schedule a tray restart.", error);
    return false;
  }
}

export function clearTrayRestart() {
  try {
    fs.rmSync(marker(), { force: true });
  } catch (error) {
    logger.warn("[Update] Cannot clear tray restart.", error);
  }
}

export function consumeTrayRestart(): boolean {
  if (!app.isPackaged || !fs.existsSync(marker())) return false;
  try {
    const raw = fs.readFileSync(marker(), "utf8");
    fs.unlinkSync(marker());
    if (!process.argv.includes("--updated")) return false;
    const { version, time } = JSON.parse(raw);
    const age = Date.now() - time;
    return (
      version === app.getVersion() &&
      typeof time === "number" &&
      age >= 0 &&
      age < 15 * 60_000
    );
  } catch (error) {
    clearTrayRestart();
    logger.warn("[Update] Invalid tray restart.", error);
    return false;
  }
}
