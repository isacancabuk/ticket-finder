/* ======================================================================
 * Kart hücre durumu (§12 Karar 2)
 *   none      → site linki yok ya da category o sitede takip edilmiyor ("—")
 *   searching → henüz başarılı check yok ve hata yok ("Aranıyor")
 *   error     → bu sitenin son check'i başarısız ("Hata")
 *   price     → son başarılı snapshot var; o adette fiyat yoksa satırda "Aranıyor"
 * ====================================================================== */

/**
 * @param {object} p
 * @param {boolean} p.linked - Listing'de bu sitenin linki var mı
 * @param {boolean} p.tracked - Category row'da bu site için section / category seçilmiş mi
 * @param {{lastError: string|null}|null} p.siteState - PricingSiteState
 * @param {{priceDual: number|null, priceQuad: number|null}|null} p.snapshot - En son snapshot
 * @param {boolean} [p.isSource]
 */
export function cellState({ linked, tracked, siteState, snapshot, isSource = false }) {
  if (!linked || !tracked || !siteState) return { state: "none" };
  if (siteState.lastError) return { state: "error" };
  if (!snapshot) return { state: "searching" };
  const cell = { state: "price", dual: snapshot.priceDual ?? null, quad: snapshot.priceQuad ?? null };
  if (isSource) cell.isSource = true;
  return cell;
}
