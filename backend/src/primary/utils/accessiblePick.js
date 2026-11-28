/**
 * Quickpicks kaydı erişilebilir (tekerlekli sandalye / refakatçi) kontenjanından mı?
 *
 * Bu biletler normal satış akışından alınamaz ("View only Accessible Tickets" + ayrı onay) ve
 * sistemi kullanan ekip bunları almıyor. Normal stok tükendiğinde quickpicks yalnızca bunları
 * döndürebiliyor (ör. AU Calvin Harris Brisbane: "Stage Front GA (18+ Only) - Accessible Seating.")
 * ve sistem yanlış "BULUNDU" üretiyordu. UK, MX ve AU fetcher'ları bu kayıtları atlar.
 *
 * Kayıtta ayrı bir bayrak yok (attributes boş); ad (`name`) ve açıklamaya bakılır.
 */
const ACCESSIBLE_PATTERN =
  /accessib|accesib|wheelchair|silla de ruedas|discapacidad|movilidad reducida|accompanying|acompa[ñn]ante|companion seat/i;

/**
 * @param {object} pick - Quickpicks `picks[]` öğesi
 * @returns {boolean}
 */
export function isAccessiblePick(pick) {
  if (!pick) return false;
  return ACCESSIBLE_PATTERN.test(`${pick.name || ""} ${pick.description || ""}`);
}
