import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";

/* ======================================================================
 * Fetcher regresyon testi (backend-scheduler.md §17)
 *
 *   node scripts/regression/run.js record [filtre]   → bugünkü kodla kayıt alır (gerçek istekler)
 *   node scripts/regression/run.js replay [filtre]   → kayıtlı yanıtlarla çalıştırır, sonucu kayıtla karşılaştırır
 *
 * [filtre]: girdi id'sinin başı (ör. "gigsberg", "tm-uk"). Boşsa tümü.
 * Kayıtlar: docs/listing-pricing/raw-responses/regression/<id>.json
 * ====================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "../..");
const FIXTURE_DIR = path.resolve(BACKEND_DIR, "../docs/listing-pricing/raw-responses/regression");
const RECORD_GAP_MS = 2000; // kayıtta girdiler arası bekleme (sitelere yük bindirmemek için)
const EXIT_BLOCKED = 3;

const [mode, filter = ""] = process.argv.slice(2);
if (!["record", "replay"].includes(mode)) {
  console.error("Kullanım: node scripts/regression/run.js record|replay [filtre]");
  process.exit(2);
}

const { targets, inputs } = JSON.parse(fs.readFileSync(path.join(__dirname, "inputs.json"), "utf8"));
const selected = inputs.filter((i) => i.id.startsWith(filter));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RESULT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "regression-"));

function runChild(id) {
  const resultPath = path.join(RESULT_DIR, `${id}.json`);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, "runOne.js"), mode, id, resultPath], { cwd: BACKEND_DIR });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      let result = null;
      if (fs.existsSync(resultPath)) {
        result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
        fs.unlinkSync(resultPath);
      }
      resolve({ code, result, log: out + err });
    });
  });
}

/** İki JSON değerinin farklı olduğu ilk yolları listeler */
function diffPaths(a, b, p = "", out = []) {
  if (out.length >= 10) return out;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) {
    out.push(`${p || "(kök)"}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  } else if (a && typeof a === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) diffPaths(a[k], b[k], p ? `${p}.${k}` : k, out);
  } else if (a !== b) {
    out.push(`${p || "(kök)"}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  }
  return out;
}

fs.mkdirSync(FIXTURE_DIR, { recursive: true });
let pass = 0;
let fail = 0;

for (const [i, input] of selected.entries()) {
  const label = `[${i + 1}/${selected.length}] ${input.id}`;
  const target = targets[input.target];
  let { code, result, log } = await runChild(input.id);

  // Engelde (yalnızca kayıtta, hedef izin veriyorsa) bekleyip yeniden dene
  for (let attempt = 1; mode === "record" && code === EXIT_BLOCKED && attempt <= (target.retryOnBlock || 0); attempt++) {
    const wait = target.retryDelayMs || 60000;
    console.log(`${label} ⛔ engel — ${Math.round(wait / 1000)} sn sonra yeniden deneme ${attempt}/${target.retryOnBlock}`);
    await sleep(wait);
    ({ code, result, log } = await runChild(input.id));
  }

  if (code === EXIT_BLOCKED) {
    console.log(`${label} ⛔ engel`);
    console.log(log.split("\n").filter((l) => l.includes("ENGEL")).join("\n"));
    console.log("\nKayıt durduruldu. Cookie'ler güncellendikten sonra bu girdiden devam edilebilir.");
    process.exit(EXIT_BLOCKED);
  }
  if (!result) {
    console.log(`${label} ❌ sonuç alınamadı (çıkış kodu ${code})`);
    console.log(log.split("\n").slice(-15).join("\n"));
    fail++;
    continue;
  }

  if (mode === "record") {
    const fixture = { id: input.id, input, recordedAt: new Date().toISOString(), t0: result.t0, output: result.output, requests: result.requests };
    fs.writeFileSync(path.join(FIXTURE_DIR, `${input.id}.json`), JSON.stringify(fixture, null, 1));
    const o = result.output || {};
    console.log(`${label} 💾 ${result.requests.length} istek | success=${o.success} available=${o.isAvailable} price=${o.foundPrice ?? "–"}${o.__thrown ? ` | HATA: ${o.__thrown}` : ""}`);
    pass++;
    if (i < selected.length - 1) await sleep(Math.max(RECORD_GAP_MS, target.minGapMs || 0));
  } else {
    const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, `${input.id}.json`), "utf8"));
    const diffs = diffPaths(fixture.output, result.output);
    if (diffs.length === 0) {
      console.log(`${label} ✅ aynı`);
      pass++;
    } else {
      console.log(`${label} ❌ FARKLI`);
      for (const d of diffs) console.log(`     ${d}`);
      fail++;
    }
  }
}

console.log(`\n${mode === "record" ? "Kaydedilen" : "Aynı"}: ${pass} | ${mode === "record" ? "Başarısız" : "Farklı"}: ${fail}`);
process.exit(fail ? 1 : 0);
