/**
 * First seat algoritması ve çakışma kontrolü (docs/event-prep/backend.md §First seat).
 *
 * Row her zaman "." olduğu için aynı section'daki iki ilanın koltuk aralığı çakışmamalı.
 * Bir ilan [firstSeat, firstSeat + quantity - 1] koltuklarını kaplar. Bir grubun bütün
 * section'ları aynı ilan satırlarını aldığı için kontrol grup içinde yapılır.
 *
 * Yeni satır: her adedin kendi başlangıcı var, adet kadar ilerleyerek çakışmayan ilk değer
 * (aradan silinen satırın yeri de dolar). Listede olmayan adetler 500'den sonraki ilk boş koltuk.
 * Örnek diziler:
 *   blok  2-2-2-4-4-4       → 100 102 104 200 204 208
 *   floor 2-2-4-4-6-6-8-10  → 100 102 200 204 300 306 350 400
 */
const BASE_SEATS = { 2: 100, 3: 150, 4: 200, 5: 250, 6: 300, 8: 350, 10: 400 };
const OTHER_BASE_SEAT = 500;

function overlaps(a, b) {
  return a.firstSeat <= b.firstSeat + b.quantity - 1 && b.firstSeat <= a.firstSeat + a.quantity - 1;
}

/**
 * @param {number} quantity
 * @param {{ firstSeat: number, quantity: number }[]} taken  aynı gruptaki mevcut satırlar
 */
export function nextFreeSeat(quantity, taken) {
  const base = BASE_SEATS[quantity];
  const step = base ? quantity : 1;
  for (let seat = base ?? OTHER_BASE_SEAT; seat < 1_000_000; seat += step) {
    const candidate = { firstSeat: seat, quantity };
    if (!taken.some((t) => overlaps(candidate, t))) return seat;
  }
  throw new Error("Boş koltuk bulunamadı");
}

/**
 * firstSeat'i boş olan satırlara sırayla değer verir; dolu olanlara dokunmaz.
 * @param {{ quantity: number, firstSeat?: number|null }[]} rows
 * @returns {{ quantity: number, firstSeat: number }[]} yeni dizi
 */
export function assignFirstSeats(rows) {
  const taken = rows
    .filter((r) => Number.isInteger(r.firstSeat))
    .map((r) => ({ firstSeat: r.firstSeat, quantity: r.quantity }));
  return rows.map((r) => {
    if (Number.isInteger(r.firstSeat)) return { ...r };
    const firstSeat = nextFreeSeat(r.quantity, taken);
    taken.push({ firstSeat, quantity: r.quantity });
    return { ...r, firstSeat };
  });
}

/**
 * Çakışan satır çiftleri (index'ler).
 * @param {{ quantity: number, firstSeat: number }[]} rows
 * @returns {[number, number][]}
 */
export function findSeatConflicts(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (overlaps(rows[i], rows[j])) out.push([i, j]);
    }
  }
  return out;
}
