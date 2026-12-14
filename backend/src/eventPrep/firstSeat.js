/**
 * First seat algoritması ve çakışma kontrolü (docs/event-prep/backend.md §First seat).
 *
 * Row her zaman "." olduğu için aynı section'daki iki ilanın koltuk aralığı çakışmamalı.
 * Bir ilan [firstSeat, firstSeat + quantity - 1] koltuklarını kaplar. Bir grubun bütün
 * section'ları aynı ilan satırlarını aldığı için kontrol grup içinde yapılır.
 *
 * Yeni satır: başlangıç 2'li (ve altı) için 100, 4'lü ve üstü için 200; 5'er artarak
 * çakışmayan ilk değer. Örnek diziler:
 *   blok  2-2-2-4-4-4       → 100 105 110 200 205 210
 *   floor 2-2-4-4-6-6-8-10  → 100 105 200 205 210 220 230 240
 */
export const SEAT_STEP = 5;

export function baseSeat(quantity) {
  return quantity < 4 ? 100 : 200;
}

function overlaps(a, b) {
  return a.firstSeat <= b.firstSeat + b.quantity - 1 && b.firstSeat <= a.firstSeat + a.quantity - 1;
}

/**
 * @param {number} quantity
 * @param {{ firstSeat: number, quantity: number }[]} taken  aynı gruptaki mevcut satırlar
 */
export function nextFreeSeat(quantity, taken) {
  for (let seat = baseSeat(quantity); seat < 1_000_000; seat += SEAT_STEP) {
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
