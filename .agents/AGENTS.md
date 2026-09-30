# Project Rules

## Kod Değişikliği Öncesi Zorunlu Doküman Okuma

Proje, amaçları ve veri modelleri birbirinden bağımsız iki ana dünyaya (**Primary** ve **Secondary**) ayrılmıştır. 
Herhangi bir kod değişikliği, fetcher geliştirme, servis revizyonu veya arayüz güncellemesi yapmadan önce çalışılan alana ait dokümantasyon **mutlaka** okunmalıdır:

---

### 1. Primary Sistemi İçin Zorunlu Dokümanlar (`docs/primary/`)

Ticketmaster bölge portalları, FIFA, TicketOne, Funcode, Stade de France, Andre Rieu vb. birincil bilet sağlayıcıları üzerinde çalışırken:

1. **[`docs/primary/FETCHER_CONTRACT.md`](file:///Users/isacancabuk/ticketmasteruk/docs/primary/FETCHER_CONTRACT.md)** — Zorunlu davranış kuralları ve dönüş kontratı:
   - `minSeats` = Aynı satırdaki (row) **fiziksel olarak yan yana / ardışık (consecutive/adjacent)** koltuk sayısıdır. Toplam kullanılabilir koltuk sayısı KESİNLİKLE DEĞİLDİR. Step-aware sliding window uygulanmalıdır.
   - `priceExceeded` sadece kriterlere uygun koltuk grubu bulunduğunda ve fiyat `maxPrice` limitini aştığında `true` olabilir.
   - `placesCount` filtrelerden tamamen bağımsızdır; stadyum/salon genelindeki toplam bilet sayısını temsil eder.
   - Fiyatlar yerel para biriminde cent cinsindendir.
2. **[`docs/primary/ARCHITECTURE.md`](file:///Users/isacancabuk/ticketmasteruk/docs/primary/ARCHITECTURE.md)** — Sistem mimarisi, karesel öncelik kuyruğu (`score = seconds × (1 + priority²)`), grup çalıştırma modelleri (`runQueryGroup.js`), otomatik çerez hasatçıları (`*-harvester.js`) ve Telegram bildirim kuralları.
3. **[`docs/primary/CHANGE_SURFACE.md`](file:///Users/isacancabuk/ticketmasteruk/docs/primary/CHANGE_SURFACE.md)** — Yeni domain, alan veya UI bileşeni eklerken değiştirilmesi gereken dosyalar.
4. **[`docs/primary/CODEBASE_MAP.md`](file:///Users/isacancabuk/ticketmasteruk/docs/primary/CODEBASE_MAP.md)** — Primary backend ve frontend dosya haritası.
5. **[`docs/primary/CURRENT_STATE.md`](file:///Users/isacancabuk/ticketmasteruk/docs/primary/CURRENT_STATE.md)** — Desteklenen domain'ler, `Query` modeli alanları ve bilinen sınırlar.
6. **[`docs/primary/API_ENDPOINTS.md`](file:///Users/isacancabuk/ticketmasteruk/docs/primary/API_ENDPOINTS.md)** — Birincil bilet platformlarının API uç noktaları, HTTP metotları ve çerez mekanizmaları.

---

### 2. Secondary Sistemi İçin Zorunlu Dokümanlar (`docs/secondary/`)

Viagogo, StubHub, Gigsberg, Vivid Seats, Ticombo, TixStock ikincil pazar yerleri veya ilan fiyatlandırma modülleri üzerinde çalışırken:

1. **[`docs/secondary/FETCHER_CONTRACT.md`](file:///Users/isacancabuk/ticketmasteruk/docs/secondary/FETCHER_CONTRACT.md)** — Secondary fetcher davranış ve dönüş kuralları:
   - **Toplam Grup Bütçesi (Total Group Price):** Fiyatlar tek bilet DEĞİL, `minSeats × perTicketPrice` formülüyle **EUR cent** cinsinden toplam grup maliyeti olarak hesaplanır.
   - **Split-Vector & Prevent Single:** Satıcının ilan için belirlediği tek bilet bırakmama veya bölünememe kuralları (`canPurchaseQuantity`) doğrulanmalıdır.
   - **Çift Doluluk:** Hem seçilen bölümün (`placesCount`), hem salon genelinin (`totalPlacesCount`) bilet sayısı döndürülür.
2. **[`docs/secondary/ARCHITECTURE.md`](file:///Users/isacancabuk/ticketmasteruk/docs/secondary/ARCHITECTURE.md)** — Tek kartta çoklu site modeli (`orderNo` eşleşmesi), 6 pazar yeri entegrasyonu, bağımsız paralel scheduler'lar, `computeBestPrice()` algoritması, Geocoding ve General Search (Explore) motoru.
3. **[`docs/secondary/CHANGE_SURFACE.md`](file:///Users/isacancabuk/ticketmasteruk/docs/secondary/CHANGE_SURFACE.md)** — Yeni bir ikincil pazar yeri ekleme adımları ve alan güncellemeleri.
4. **[`docs/secondary/CODEBASE_MAP.md`](file:///Users/isacancabuk/ticketmasteruk/docs/secondary/CODEBASE_MAP.md)** — Secondary modülleri (`fetch/`, `search/`, `generalSearch/`, `manifest/`, `scheduler/`, `shared/`) ve arayüz haritası.
5. **[`docs/secondary/CURRENT_STATE.md`](file:///Users/isacancabuk/ticketmasteruk/docs/secondary/CURRENT_STATE.md)** — 6 aktif platformun güncel durumu, `SecondaryQuery` veritabanı şeması ve operasyonel detaylar.
6. **[`docs/secondary/API_ENDPOINTS.md`](file:///Users/isacancabuk/ticketmasteruk/docs/secondary/API_ENDPOINTS.md)** — 6 pazar yerinin availability, search, explore ve manifest API'leri ile Hawk/çerez kimlik doğrulamaları.
7. **[`docs/listing-pricing/header-inputs.md`](file:///Users/isacancabuk/ticketmasteruk/docs/listing-pricing/header-inputs.md)** — İlan fiyatlandırma (listing pricing helper) sayfası Multi-Step Form (Stepper / Wizard) spesifikasyonu.

---

### 3. Ortak Modüller (`shared`, `prisma`, `routes`)

Eğer `backend/prisma/schema.prisma`, `backend/src/shared/` (`fxService.js`, `classifyManifestSection.js`), `backend/start.js` veya `frontend/src/Shared/` üzerinde çalışılıyorsa, hem **Primary** hem **Secondary** sistemlerinin çalışma mantığı göz önünde bulundurulmalı ve değişikliklerin her iki taraftaki etkileri test edilmelidir.
