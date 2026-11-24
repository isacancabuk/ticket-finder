/**
 * Watchdog'un I/O tarafı: heartbeat dosyalarını okur, süreçlerin yaşayıp yaşamadığına,
 * harvester /health endpoint'lerine, veritabanına ve cloudflared tüneline bakar.
 */
import fs from "fs";
import axios from "axios";
import { execFile } from "child_process";
import { heartbeatFile } from "./heartbeat.js";

export function readHeartbeat(mode) {
  try {
    return JSON.parse(fs.readFileSync(heartbeatFile(mode), "utf8"));
  } catch {
    return null;
  }
}

export function isPidAlive(pid) {
  if (!pid) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

export async function fetchHarvesterHealth(port) {
  try {
    const res = await axios.get(`http://127.0.0.1:${port}/health`, {
      timeout: 5000,
      validateStatus: () => true,
    });
    if (res.data && typeof res.data === "object") return { reachable: true, data: res.data };
    return { reachable: false, error: `HTTP ${res.status}` };
  } catch (err) {
    return { reachable: false, error: err.code || err.message };
  }
}

function withTimeout(promise, ms, label) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(`${label} ${ms / 1000} sn'de yanıt vermedi`)), ms);
    }),
  ]);
}

/** @returns {Promise<{ status: "ok"|"down", reason: string|null }>} */
export async function checkDatabase() {
  try {
    const { default: prisma } = await import("../../prisma.js");
    await withTimeout(prisma.$queryRaw`SELECT 1`, 8000, "Veritabanı");
    return { status: "ok", reason: null };
  } catch (err) {
    return { status: "down", reason: `Postgres erişilemiyor (docker açık mı?): ${String(err.message).slice(0, 120)}` };
  }
}

/** cloudflared süreci çalışıyor mu (site → API bağlantısı). */
export function checkTunnel() {
  return new Promise((resolve) => {
    execFile("pgrep", ["-f", "cloudflared tunnel"], (err, stdout) => {
      if (!err && String(stdout).trim()) resolve({ status: "ok", reason: null });
      else resolve({ status: "down", reason: "cloudflared çalışmıyor — canlı site API'ye ulaşamaz" });
    });
  });
}
