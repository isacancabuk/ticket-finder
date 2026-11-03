import { detectStep } from "../../primary/services/evaluateAvailability.js";

/* ======================================================================
 * Adet kuralları: bir market listing'den TAM 2 (ya da 4) bilet alınabiliyor mu
 * (§2 Karar 3, §6.1, §14 Karar 6)
 * ====================================================================== */

/**
 * TixStock split kuralları (§6.1 TixStock). Secondary'nin getEffectivePurchaseQuantity'si "en az N" mantığıyla
 * çalışıyor; listing pricing'de market listing ancak tam N bilet alınabiliyorsa sayılır.
 *
 * @param {object} p
 * @param {number} p.available - quantity_available
 * @param {number} [p.display] - display_quantity (0 / boş = sınır yok)
 * @param {string} [p.splitType] - ticket.split_type
 * @param {number} [p.splitQuantity] - "Sell In Multiples" çarpanı (varsayılan 2)
 * @param {number} quantity - 2 ya da 4
 */
export function tixstockCanBuyExactly({ available, display, splitType, splitQuantity }, quantity) {
  let max = available || 0;
  if (display && display > 0 && display < max) max = display;
  if (max < quantity) return false;

  switch ((splitType || "").trim()) {
    case "All Together":
      return max === quantity;
    case "Avoid Leaving One Ticket":
      return max - quantity !== 1;
    case "Sell In Multiples":
      return quantity % (splitQuantity > 0 ? splitQuantity : 2) === 0;
    default: // "No Preferences", "Single Tickets", "Single Seats"
      return true;
  }
}

/** Vivid: `m` alanı satın alınabilir adetlerin virgüllü listesi ("1,2,3") */
export function vividCanBuy(mField, quantity) {
  return String(mField ?? "")
    .split(",")
    .map((x) => Number(x.trim()))
    .includes(quantity);
}

/**
 * Primary (Ticketmaster EU): Aynı satırda yan yana en az `quantity` koltuk oluşturan koltukların sayısı.
 * Adım duyarlı (1,2,3 ya da 2,4,6 numaralama; Primary'nin detectStep'i).
 * Örnek: [1,2,3, 7, 9,10] ve quantity 2 → 1,2,3 ve 9,10 → 5 koltuk.
 *
 * @param {Array<number|string>} seats
 * @param {number} quantity
 * @returns {number}
 */
export function seatsInAdjacentRuns(seats, quantity) {
  const sorted = seats
    .map(Number)
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);
  if (sorted.length < quantity) return 0;

  const step = detectStep(sorted);
  let total = 0;
  let run = 1;
  for (let i = 1; i <= sorted.length; i++) {
    if (i < sorted.length && sorted[i] === sorted[i - 1] + step) {
      run++;
    } else {
      if (run >= quantity) total += run;
      run = 1;
    }
  }
  return total;
}
