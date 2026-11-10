import fs from "fs";
import path from "path";

/**
 * Ticketmaster FR — görülmüş blokların kalıcı kaydı.
 *
 * FR koltuk planı API'si (donnee-plan-interactif, e:2) yalnızca o an koltuğu olan blokları
 * adlarıyla döner. Salonun tüm bloklarının adlarını veren bir kaynak yoktur: statik plan
 * dosyaları (pv_{idmanif}_c.map / .map) sadece poligon ve koordinat içerir, adlar plan
 * görselinin içindedir.
 *
 * Bu yüzden bir etkinlikte herhangi bir zamanda görülen her blok buraya yazılır ve manifest,
 * o an koltuğu olmayan ama daha önce görülmüş blokları da listeler. Liste zamanla dolar;
 * hiç koltuğu görülmemiş bir blok burada olmaz (elle girilebilir).
 *
 * Dosya scheduler ve API process'leri tarafından ortak kullanılır: yazma atomiktir ve
 * her okumada dosya değişmişse yeniden yüklenir.
 */

const STORE_FILE = path.resolve("fr-known-blocks.json");

let store = {}; // idmanif → { code: name }
let loadedMtimeMs = -1;

function reloadIfChanged() {
  try {
    const { mtimeMs } = fs.statSync(STORE_FILE);
    if (mtimeMs === loadedMtimeMs) return;
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));
    if (parsed && typeof parsed === "object") store = parsed;
    loadedMtimeMs = mtimeMs;
  } catch (err) {
    // Dosya yoksa boş başla; bozuksa mevcut bellekteki kopyayla devam et
    if (err.code === "ENOENT") loadedMtimeMs = -1;
  }
}

/**
 * Bir etkinlikte görülen blokları kaydeder (yalnızca yeni blok varsa diske yazar).
 * @param {string|number} idmanif
 * @param {Array<{code: string, name?: string}>} blocks
 */
export function rememberFrBlocks(idmanif, blocks) {
  if (!idmanif || !Array.isArray(blocks) || blocks.length === 0) return;
  try {
    reloadIfChanged();
    const key = String(idmanif);
    const known = store[key] || {};
    let changed = false;
    for (const b of blocks) {
      const code = b?.code != null ? String(b.code).trim() : "";
      if (!code) continue;
      const name = b.name != null && String(b.name).trim() ? String(b.name).trim() : code;
      if (known[code] !== name) {
        known[code] = name;
        changed = true;
      }
    }
    if (!changed) return;
    store[key] = known;
    const tmp = `${STORE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf-8");
    fs.renameSync(tmp, STORE_FILE);
    loadedMtimeMs = fs.statSync(STORE_FILE).mtimeMs;
  } catch (err) {
    console.warn("[frKnownBlocks] Blok kaydı yazılamadı:", err.message);
  }
}

/**
 * @param {string|number} idmanif
 * @returns {Array<{code: string, name: string}>}
 */
export function getKnownFrBlocks(idmanif) {
  reloadIfChanged();
  const known = store[String(idmanif)] || {};
  return Object.entries(known).map(([code, name]) => ({ code, name }));
}
