# Project Rules

## Backend Kod Değişikliği Öncesi Zorunlu Doküman Okuma

Backend'de fetcher (`fetch-*.js`), scraper, servis (`runQuery.js`, `evaluateAvailability.js`, `startScheduler.js`) veya manifest kodu değiştirmeden önce **mutlaka** şu dokümanları oku:

1. **`FETCHER_CONTRACT.md`** — Tüm fetcher'ların uyması gereken parametre tanımları, return kontratı ve davranış kuralları. Özellikle:
   - `minSeats` = aynı satırdaki (row) **ardışık (consecutive/adjacent) koltuk** sayısı. Toplam available koltuk sayısı DEĞİL.
   - `priceExceeded` sadece gerçek eşleşen koltuk grupları bulunduğunda true olabilir.
   - `placesCount` filtrelerden tamamen bağımsızdır.
2. **`ARCHITECTURE.md`** — Sistem mimarisi, scheduler davranışı, query grouping pattern'leri.
3. **`CHANGE_SURFACE.md`** — Hangi değişiklik için hangi dosyaların etkileneceği.
4. **`CODEBASE_MAP.md`** — Dosya haritası ve sorumluluklar.
5. **`CURRENT_STATE.md`** — Mevcut feature durumu ve query field tanımları.
6. **`API_ENDPOINTS.md`** — External API endpoint'leri, URL pattern'leri ve header gereksinimleri.
