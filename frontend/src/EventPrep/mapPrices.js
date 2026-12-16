/**
 * Harita üzerinde fiyat gösterimi: grubun EUR fiyat aralığını (bilet başına) blokların içine tek satır yazar.
 * Yazı boyu haritada ortaktır; sığmayan bloklar küçülür, yine sığmazsa yazılmaz
 * (adet adet fiyatlar ipucunda ve grup listesinde görünür).
 */
import { centsToEuroInput, euroToCents, qtyLabel } from "./prepUtils";

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_PX = 8; // ekranda okunabilir en küçük yazı
const COMMON_MIN_PX = 10.5; // ortak boy bundan küçük olmaz; daha dar bloklar kendi boyuna iner
const MAX_PX = 13;
const LINE_H = 1.18;

const euro = (cents) => `${centsToEuroInput(cents)} €`;

/** Grubun geçerli fiyatları, adede göre sıralı: [{ quantity, cents }] */
export function groupPrices(group) {
  return group.listings
    .map((l) => ({ quantity: Number(l.quantity) || 0, cents: euroToCents(l.price) }))
    .filter((l) => l.quantity > 0 && Number.isFinite(l.cents) && l.cents > 0)
    .sort((a, b) => a.quantity - b.quantity || a.cents - b.cents);
}

const rangeText = (cents) => {
  const min = Math.min(...cents);
  const max = Math.max(...cents);
  return min === max ? euro(min) : `${centsToEuroInput(min)}–${euro(max)}`;
};

/** Adet başına tek satır (aynı adet birden çoksa aralık): [{ qty: "2'li", text: "180–200 €" }] */
export function priceRows(prices) {
  return [...new Set(prices.map((p) => p.quantity))].map((q) => ({
    qty: qtyLabel(q),
    text: rangeText(prices.filter((p) => p.quantity === q).map((p) => p.cents)),
  }));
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
    const labels = [...g.querySelectorAll("text:not(.ep-price)")].map((el) => ({ el, ...boxIn(g, el) }));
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

/** Yazının genişliği / yazı boyu (VenueMap.module.css .ep-price ile aynı yazı tipi) */
const ruler = document.createElement("canvas").getContext("2d");
function widthRatio(text) {
  ruler.font = "500 100px Roboto, system-ui, sans-serif";
  return ruler.measureText(text).width / 100;
}

/** Yazının verilen boyda sığdığı yer; sığmıyorsa null. shift: blok adının kayma miktarı [x, y] */
function place(block, text, size) {
  const { box, labels, inside } = block;
  const w = (widthRatio(text) + 0.4) * size; // yanlarda boşluk
  const h = LINE_H * size;
  const gap = size * 0.1;
  const fits = (r) => [r.x1, (r.x1 + r.x2) / 2, r.x2].every((x) => [r.y1, (r.y1 + r.y2) / 2, r.y2].every((y) => inside(x, y)));
  const rect = (cx, cy) => ({ x1: cx - w / 2, x2: cx + w / 2, y1: cy - h / 2, y2: cy + h / 2 });

  // Tek ad varsa ad + fiyat birlikte ortalanır: önce adın yerine, sığmazsa bloğun ortasına
  if (labels.length === 1) {
    const [l] = labels;
    const lift = (h + gap) / 2;
    for (const [cx, cy] of [[l.cx, l.cy], [box.cx, l.cy], [box.cx, box.cy]]) {
      const [dx, dy] = [cx - l.cx, cy - l.cy - lift];
      const r = rect(cx, l.y2 + dy + gap + h / 2);
      if (fits(r) && fits({ x1: l.x1 + dx, x2: l.x2 + dx, y1: l.y1 + dy, y2: l.y2 + dy })) return { cx, top: r.y1, shift: [dx, dy] };
    }
  }
  // Ad yoksa bloğun ortası; birden çok ad ya da dikey ad varsa adın altı
  const spots = labels.length ? labels.flatMap((l) => [[l.cx, l.y2 + gap + h / 2], [box.cx, l.y2 + gap + h / 2]]) : [[box.cx, box.cy]];
  for (const [cx, cy] of spots) {
    const r = rect(cx, cy);
    if (!labels.some((l) => overlaps(r, l)) && fits(r)) return { cx, top: r.y1 };
  }
  return null;
}

const largestFit = (block, text, minSize, maxSize) => {
  const step = (maxSize - minSize) / 8;
  for (let i = 0; i <= 8; i++) if (place(block, text, maxSize - i * step)) return maxSize - i * step;
  return null;
};

/** Fiyat yazılarını baştan çizer. views: mapState.shapeViews */
export function drawPrices(root, blocks, views) {
  root.querySelectorAll(".ep-price").forEach((t) => t.remove());
  for (const b of blocks) for (const l of b.labels) l.el.style.translate = "";
  const scale = root.querySelector("svg")?.getScreenCTM()?.a;
  if (!scale) return;

  // Aynı fiyatlı bloklar aynı biçimde yazılır: birine bile "70–82 €" sığmayıp "70–82" sığıyorsa hepsinde € düşer
  const byText = new Map();
  for (const block of blocks) {
    const prices = views?.get(block.id)?.prices || [];
    if (!prices.length) continue;
    const text = rangeText(prices.map((p) => p.cents));
    byText.set(text, [...(byText.get(text) || []), block]);
  }
  const items = [];
  for (const [full, list] of byText) {
    const [a, b] = [full, full.replace(" €", "")].map((text) => list
      .map((block) => ({ block, text, size: largestFit(block, text, MIN_PX / scale, MAX_PX / scale) }))
      .filter((i) => i.size));
    items.push(...(a.length >= b.length ? a : b));
  }
  const common = Math.max(COMMON_MIN_PX / scale, Math.min(...items.map((i) => i.size)));

  for (const { block, text, size: own } of items) {
    const size = Math.min(own, common);
    const pos = place(block, text, size) || place(block, text, own);
    if (pos.shift) block.labels[0].el.style.translate = pos.shift.map((v) => `${v}px`).join(" ");
    const el = document.createElementNS(SVG_NS, "text");
    el.setAttribute("class", "ep-price");
    el.setAttribute("x", pos.cx);
    el.setAttribute("y", pos.top + 0.92 * size);
    el.style.fontSize = `${size}px`;
    el.textContent = text;
    block.g.appendChild(el);
  }
}
