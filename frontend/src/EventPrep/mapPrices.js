/**
 * Harita üzerinde fiyat gösterimi: grubun EUR fiyatlarını (bilet başına) blok şekillerinin içine yazar.
 * Yazı bloğa sığmıyorsa kısa biçime düşer, o da sığmazsa yazılmaz (fiyat ipucunda ve grup listesinde görünür).
 */
import { centsToEuroInput, euroToCents, qtyLabel } from "./prepUtils";

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_PX = 8; // ekranda okunabilir en küçük yazı
const MAX_PX = 14;
const CHAR_W = 0.58; // ortalama karakter genişliği / yazı boyu
const LINE_H = 1.18;

const euro = (cents) => `${centsToEuroInput(cents)} €`;

/** Grubun geçerli fiyatları, adede göre sıralı: [{ quantity, cents }] */
export function groupPrices(group) {
  return group.listings
    .map((l) => ({ quantity: Number(l.quantity) || 0, cents: euroToCents(l.price) }))
    .filter((l) => l.quantity > 0 && Number.isFinite(l.cents) && l.cents > 0)
    .sort((a, b) => a.quantity - b.quantity || a.cents - b.cents);
}

/** "2'li 180 € · 4'lü 340,50 €" */
export const priceSummary = (prices) => prices.map((p) => `${qtyLabel(p.quantity)} ${euro(p.cents)}`).join(" · ");

/** Blok içine yazılacak biçimler, en ayrıntılıdan en kısaya (her biri satır listesi) */
export function priceVariants(prices) {
  if (!prices.length) return [];
  const cents = prices.map((p) => p.cents);
  const min = Math.min(...cents);
  const max = Math.max(...cents);
  if (min === max) return [[euro(min)], [centsToEuroInput(min)]];
  const range = `${centsToEuroInput(min)}–${centsToEuroInput(max)}`;
  const short = [[`${range} €`], [range], [`${centsToEuroInput(min)}–`, euro(max)]];
  // Şekle birden çok grup düşüyorsa aynı adet tekrar eder: adet adet yazmak yanıltır, aralık yazılır
  if (new Set(prices.map((p) => p.quantity)).size < prices.length) return short;
  return [prices.map((p) => `${qtyLabel(p.quantity)} ${euro(p.cents)}`), ...short];
}

// ── Yerleşim ───────────────────────────────────────────────────────────

/** el'in kutusu, g'nin koordinatlarında */
function boxIn(g, el) {
  const b = el.getBBox();
  const m = g.getCTM().inverse().multiply(el.getCTM());
  const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]
    .map(([x, y]) => new DOMPoint(x, y).matrixTransform(m));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x1, x2, y1, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
}

/** Haritadaki bloklar ve blok adlarının yerleri (SVG değişmedikçe bir kez ölçülür) */
export function measureBlocks(root) {
  const out = [];
  for (const g of root.querySelectorAll("[data-section]")) {
    const labels = [...g.querySelectorAll("text:not(.ep-price)")].map((t) => boxIn(g, t));
    for (const el of g.querySelectorAll(".block")) {
      const box = boxIn(g, el);
      const toEl = el.getCTM().inverse().multiply(g.getCTM());
      const inside = (x, y) => el.isPointInFill(new DOMPoint(x, y).matrixTransform(toEl));
      const own = labels.filter((l) => inside(l.cx, l.cy));
      out.push({ id: g.getAttribute("data-section"), g, box, inside, labels: own });
    }
  }
  return out;
}

const overlaps = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/** Satırların sığdığı en büyük yazı boyu ve yeri; sığmıyorsa null */
function fit(block, lines, minSize, maxSize) {
  const { box, labels, inside } = block;
  const chars = Math.max(...lines.map((l) => l.length));
  for (let size = maxSize; size >= minSize; size -= Math.max((maxSize - minSize) / 6, 0.01)) {
    const w = chars * CHAR_W * size;
    const h = lines.length * LINE_H * size;
    const gap = size * 0.15;
    // Önce blok adının altı, sonra üstü; ad yoksa bloğun ortası
    const spots = labels.length
      ? labels.flatMap((l) => [[l.cx, l.y2 + gap + h / 2], [box.cx, l.y2 + gap + h / 2], [l.cx, l.y1 - gap - h / 2], [box.cx, l.y1 - gap - h / 2]])
      : [[box.cx, box.cy]];
    for (const [cx, cy] of spots) {
      const r = { x1: cx - w / 2, x2: cx + w / 2, y1: cy - h / 2, y2: cy + h / 2 };
      if (labels.some((l) => overlaps(r, l))) continue;
      const points = [r.x1, cx, r.x2].flatMap((x) => [[x, r.y1], [x, cy], [x, r.y2]]);
      if (points.every(([x, y]) => inside(x, y))) return { size, cx, top: r.y1 };
    }
  }
  return null;
}

/** Fiyat yazılarını baştan çizer. views: mapState.shapeViews */
export function drawPrices(root, blocks, views) {
  root.querySelectorAll(".ep-price").forEach((t) => t.remove());
  const scale = root.querySelector("svg")?.getScreenCTM()?.a;
  if (!scale) return;
  for (const block of blocks) {
    const variants = priceVariants(views?.get(block.id)?.prices || []);
    for (const lines of variants) {
      const pos = fit(block, lines, MIN_PX / scale, MAX_PX / scale);
      if (!pos) continue;
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("class", "ep-price");
      text.style.fontSize = `${pos.size}px`;
      lines.forEach((line, i) => {
        const span = document.createElementNS(SVG_NS, "tspan");
        span.setAttribute("x", pos.cx);
        span.setAttribute("y", pos.top + (i * LINE_H + 0.92) * pos.size);
        span.textContent = line;
        text.appendChild(span);
      });
      block.g.appendChild(text);
      break;
    }
  }
}
