import "../../src/loadEnv.js";
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { setupHarness, normalizeOutput } from "./harness.js";

/* ======================================================================
 * Tek bir test girdisini çalıştırır (run.js tarafından ayrı süreçte çağrılır).
 *   node scripts/regression/runOne.js record|replay <inputId> <resultPath>
 * ====================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_DIR = path.resolve(__dirname, "../..");
export const FIXTURE_DIR = path.resolve(BACKEND_DIR, "../docs/listing-pricing/raw-responses/regression");

const [mode, inputId, resultPath] = process.argv.slice(2);
// Harness dosya yazmayı kapatmadan önce gerçek yazma fonksiyonunu sakla (sonuç dosyası için)
const writeResult = fs.writeFileSync.bind(fs);
const { targets, inputs } = JSON.parse(fs.readFileSync(path.join(__dirname, "inputs.json"), "utf8"));
const input = inputs.find((i) => i.id === inputId);
if (!input) {
  console.error(`Bilinmeyen girdi: ${inputId}`);
  process.exit(2);
}
const target = targets[input.target];
const fixturePath = path.join(FIXTURE_DIR, `${inputId}.json`);
const fixture = mode === "replay" ? JSON.parse(fs.readFileSync(fixturePath, "utf8")) : {};

const recorded = setupHarness(mode, fixture, { minGapMs: target.minGapMs || 0 });

// Ortam değişkeni referanslarını çöz ({ env: "TM_DE_COOKIE" } → değer)
const resolveArg = (a) => (a && typeof a === "object" && !Array.isArray(a) && a.env ? process.env[a.env] || "" : a);

const mod = await import(pathToFileURL(path.join(BACKEND_DIR, target.module)).href);
const fn = mod[target.export];
let output;
try {
  output = target.positional ? await fn(...input.args.map(resolveArg)) : await fn(input.args);
} catch (err) {
  output = { __thrown: err.message };
}
const normalized = normalizeOutput(output ?? null);

// Sonuç, üst sürecin verdiği geçici dosyaya yazılır (stdout büyük çıktıda kesilebiliyor)
writeResult(resultPath, JSON.stringify({ output: normalized, t0: recorded.t0, requests: mode === "record" ? recorded.requests : undefined }));
process.exit(0);
