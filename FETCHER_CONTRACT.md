# FETCHER CONTRACT

Bu doküman, bilet takip sistemindeki tüm fetcher (veri kazıyıcı/scraper) modüllerinin uyması gereken zorunlu davranış kurallarını, parametre tanımlarını ve dönüş (return) kontratını belirler. Yeni bir fetcher yazılırken veya mevcut bir fetcher güncellenirken bu kurallara uyulması zorunludur. Bu dokümana uymayan bir fetcher **hatalı** kabul edilir.

---

## 1. Giriş

Fetcher'lar, farklı bilet platformlarının API'lerinden veya web arayüzlerinden bilet durumlarını ve fiyatlarını sorgulamakla sorumludur. Bilet platformlarının çeşitliliği nedeniyle, scheduler ve üst katmanlar ile fetcher'lar arasında tutarlı bir etkileşim sağlamak amacıyla bu kontrat tanımlanmıştır.

---

## 2. Giriş Parametreleri (Input Contract)

Her fetcher fonksiyonu tek bir nesne (object) parametresi almalı ve bu nesne içinde aşağıdaki alanları kabul etmelidir:

| Parametre | Tip | Açıklama |
|-----------|-----|----------|
| `eventId` | string | Etkinliğin platform-spesifik benzersiz kimliği (UUID, sayısal ID vb.) |
| `section` | string \| null | Hedef bölüm(ler). `null` ise tüm bölümler taranır (broad mode). Boşluk veya virgül ile ayrılmış birden fazla bölüm içerebilir. |
| `minSeats` | number (default: 1) | **Aynı satırdaki (row) ardışık (consecutive/adjacent) koltuk sayısı.** Bu "toplam available koltuk" anlamına gelmez. |
| `maxPrice` | number \| null | Domain'in yerel para biriminde cent cinsinden maksimum bilet fiyatı limitidir. `null` ise limit yok demektir. |
| `_sharedData` | object \| null | Grouped execution için önceden çekilmiş ortak veri. Bu parametre doluyken fetcher HTTP çağrısı YAPMAMALIDIR. |

### ⚠️ KRİTİK KURAL — `minSeats` Tanımı:
- **`minSeats = 1`**: Herhangi bir uygun tekil koltuk yeterlidir.
- **`minSeats = 2`**: Aynı row'da fiziksel olarak yanyana olan 2 koltuk bulunmalıdır.
- **`minSeats = N`**: Aynı row'da fiziksel olarak yanyana olan N koltuk bulunmalıdır.
- **STEP-AWARE:** Bazı mekanlar koltukları 1,2,3,4 (step=1) yerine 2,4,6,8 veya 1,3,5,7 (step=2) şeklinde numaralar. `hasConsecutiveSeats()` fonksiyonu otomatik olarak dominant step'i algılar (`detectStep()` ile) ve buna göre ardışıklık kontrolü yapar.
- **YANLIŞ UYGULAMA:** Bölümdeki (section) toplam kullanılabilir koltuk sayısını sayıp filtrelemek.
- **DOĞRU UYGULAMA:** Koltukları `section` -> `row` bazında gruplamak, `position` değerlerine göre sıralamak ve ardışık giden koltukları bulmak için kayan pencere (sliding window) algoritması çalıştırmak.
- **Referans Dosyalar:** 
  - [fetch-pl.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-pl.js) içindeki `hasConsecutiveSeats()` fonksiyonu
  - [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-andre.js) içindeki Phase 2 sliding window değerlendirmesi

---

## 3. Çıkış Kontratı (Return Contract)

Fetcher'lar her durumda belirli bir şemaya sahip bir nesne döndürmelidir.

### Başarılı Sonuç (success: true):
```js
{
  success: true,
  isAvailable: Boolean,       // Belirtilen kriterlere uyan bilet bulundu mu?
  foundPrice: Number | null,   // Kriterlere uyan en ucuz biletin fiyatı (cent cinsinden). Eşleşme yoksa null.
  priceExceeded: Boolean,      // Kriterlere uyan bilet bulundu AMA hepsi maxPrice limitini aşıyor mu?
  placesCount: Number,         // Etkinlikteki (stadyum/salon genelindeki) toplam available bilet sayısı.
  foundSection: String | null, // Eşleşen bölüm(ler)ün virgülle ayrılmış isimleri.
  eventName: String,           // Etkinlik adı.
  latencyMs: Number,           // İşlem süresi (milisaniye).
  _sharedPayload: Object | undefined // Grouped execution için sonraki sorgularla paylaşılacak ham veri.
}
```

### Hatalı Sonuç (success: false):
```js
{
  success: false,
  errorMessage: String,        // Hatanın teknik açıklaması.
  errorCategory: String,       // Hatanın kategorisi (örn. HTTP_ERROR, CONFIG_ERROR, PARSE_ERROR).
  httpStatus: Number | undefined, // Varsa dönen HTTP durum kodu.
  retryable: Boolean,          // Hatanın geçici olup olmadığı (tekrar denenebilir mi?).
  latencyMs: Number            // İşlem süresi (milisaniye).
}
```

---

## 4. Davranış Kuralları

Fetcher'ın döndürdüğü alanların değerleri aşağıdaki kurallara göre belirlenmelidir:

### `isAvailable` Kuralları:
Sadece ve sadece aşağıdaki koşulların tamamı sağlandığında `isAvailable: true` olmalıdır:
1. Hedeflenen bölümde (veya broad mode'da herhangi bir bölümde) bilet bulunmalıdır.
2. `minSeats > 1` ise, aynı sırada (row) ardışık bilet grupları bulunmalıdır.
3. Bulunan biletlerin fiyatı `maxPrice` limitinin altında veya limit eşit olmalıdır (veya `maxPrice` null olmalıdır).

### `priceExceeded` Kuralları:
Sadece ve sadece aşağıdaki koşulların tamamı sağlandığında `priceExceeded: true` olmalıdır:
1. Kriterlere uyan bilet grupları bulundu (section eşleşmesi ve minSeats ardışıklık koşulu sağlandı).
2. Ancak bu bilet gruplarının tamamının fiyatı `maxPrice` limitinin üzerindedir.
- **YANLIŞ:** Bölümde dağınık tekil koltuklar varken ve bunların fiyatları yüksekse `priceExceeded: true` döndürmek.
- **DOĞRU:** Önce ardışık koltuk gruplarının varlığını doğrula, ardından fiyat kontrolü yap. Eğer hiç ardışık koltuk grubu yoksa `priceExceeded: false` ve `foundPrice: null` olmalıdır.

### `foundPrice` Kuralları:
- `minSeats = 1`: Filtreye uyan tüm tekil koltuklar arasından en ucuzunun fiyatıdır.
- `minSeats > 1`: Sadece ardışıklık kriterini (minSeats) sağlayan koltuk gruplarının fiyatları dikkate alınmalıdır. Ardışık olmayan dağınık koltukların fiyatı `foundPrice` hesaplamasına dahil edilmemelidir.
- Her zaman uyan en ucuz bilet fiyatı (cent cinsinden) dönülmelidir.

### `placesCount` Kuralları:
- Etkinlik genelindeki toplam kullanılabilir (available) bilet sayısıdır.
- Bu değer, kullanıcının belirttiği `section`, `minSeats` ve `maxPrice` filtrelerinden **tamamen bağımsız** olmalıdır.
- Amaç, kullanıcıya stadyum/salon genelindeki genel doluluk durumunu göstermektir.

### `foundSection` Kuralları:
- `minSeats = 1`: Bilet bulunan tüm bölümler.
- `minSeats > 1`: Yalnızca ardışık koltuk grubu bulunduran bölümler eklenmelidir. Sadece dağınık tekil koltuk içeren bölümler bu listede yer almamalıdır.

### `_sharedPayload` Kuralları:
- Sadece tam bir API çağrısı yapıldığında döndürülür (yani `_sharedData` null iken).
- Fetcher, `_sharedData` parametresiyle çağrıldığında `_sharedPayload` değeri `undefined` veya eksik olmalıdır (sonsuz döngüyü ve gereksiz bellek kullanımını önlemek için).
- İçeriği: Bilet platformundan dönen tüm koltuk verisini ve UUID/ID mapping'lerini içerir, böylece sibling query'ler aynı veriyi tekrar çekmeden işleyebilir.

---

## 5. Section Parsing Kuralları

- Backend tarafında virgül veya boşluk ile ayrılmış bölüm girdileri şu şekilde parse edilir: `.split(/[\s,]+/)`
- Her bir bölüm kodu karşılaştırma yapılmadan önce büyük harfe çevrilir: `.toUpperCase()`
- Fetcher yazarken arama filtrelerindeki girdileri bu mantığa uygun şekilde normalize edip karşılaştırmak gerekir.

---

## 6. Grouped Execution Pattern

FIFA ve ANDRE gibi bilet platformlarında aynı `eventId` değerine sahip birden fazla sorgu (farklı section, minSeats veya maxPrice ile) aynı anda çalıştırılmak istenebilir. API limitlerine takılmamak için şu akış uygulanır:
1. Sibling query'lerden ilki çalıştırılır -> Fetcher tam API çağrısı yapar ve sonuçta `_sharedPayload` döndürür.
2. `_sharedPayload` scheduler tarafından yakalanır.
3. Diğer sibling query'ler için fetcher `_sharedData` parametresine bu payload verilerek çağrılır.
4. `_sharedData` dolu olduğu için fetcher HTTP isteği **yapmaz**, sadece parametredeki veriyi kullanarak kendi kriterlerine göre değerlendirme yapar.

**İlgili Sistem Dosyaları:**
- [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js): `_sharedData` parametresini fetcher'a iletir ve `_sharedPayload`'u döndürür.
- [startScheduler.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/scheduler/startScheduler.js): FIFA ve ANDRE için grouping işlemlerini koordine eder.

---

## 7. Referans Implementasyonlar

Yeni bir fetcher yazarken aşağıdaki kod taslakları ve dosyalardan yararlanabilirsiniz:

- **EU Map-Based (En basit/doğal):** [fetch-pl.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-pl.js) -> `hasConsecutiveSeats()` yardımıyla koltuk kontrolü.
- **Paylogic (Detaylı Mapping):** [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-andre.js) -> Phase 1 (bölüm/fiyat gruplama) + Phase 2 (sliding window değerlendirmesi).
- **FIFA (Shared Data):** [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fifa.js) -> `evaluateFIFACategories()` ve `_sharedData` kullanımı.
- **Grouped Execution Dağıtımı:** [startScheduler.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/scheduler/startScheduler.js) içindeki grouping blokları.

---

## 8. Fetcher-Bazlı Farklılıklar ve Özel Davranışlar

Sistemdeki her bir bilet platformu/domain için tanımlanmış özel davranışlar ve ortak kontrattan sapmalar aşağıda detaylandırılmıştır:

### A. fetch-pl.js (Poland / PL — EU Map-Based Representative)
1. **Ekstra Parametreler:** Yok.
2. **Çağrılma Mekanizması:** Standard execution akışında doğrudan `runQuery.js` tarafından çağrılmaz. EU Map-Based grubu üyesidir; scheduler veya `runQueryGroup.js` doğrudan HTTP API çağrısı yapıp dönen koltuk verisini [evaluateAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/evaluateAvailability.js) üzerinden değerlendirir.
3. **minSeats Uygulaması:** `hasConsecutiveSeats()` fonksiyonu ile row'lardaki koltukların `position` numaralarına göre sıralanıp sliding window ile doğrulanmasıyla yapılır.
4. **Grouped Execution:** Evet, `eventId + domain` bazında gruplanır. `runQueryGroup.js` tek HTTP isteği ile tüm kardeş sorguları (farklı section/maxPrice vb.) aynı anda in-memory değerlendirir.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** `.env` dosyası içindeki `TM_PL_COOKIE` çerezini kullanır.

### B. fetch-andre.js (Andre Rieu - Paylogic)
1. **Ekstra Parametreler:** `andreSharedData` (grouped execution'da `_sharedData` olarak aktarılır), `dbEventName = null`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchAndre({ ... })` şeklinde çağrılır.
3. **minSeats Uygulaması:** Phase 1 (available koltukları section+row bazında gruplama) ve Phase 2 (seating satırlarındaki koltukları `position` değerine göre sıralayıp `minSeats > 1` ise sliding window ile ardışıklık doğrulama).
4. **Grouped Execution:** Evet. `eventId` bazında gruplanır. İlk query tam istek yapar, sonraki sibling'ler ilk query'nin döndürdüğü `_sharedPayload` verisini (`_sharedData`) kullanarak sıfır HTTP çağrısı ile çalışır.
5. **Ekstra Return Alanları:** `_sharedPayload` (seating verisi, storefront verisi, sales verisi, productMap, sectionMap, eventName, eventDate içerir).
6. **Özel Davranışlar:** Paylogic API'sini (`shopping-api.protected.paylogic.com`) kullanır. JWT token değişimi (Sales API -> Storefront -> Seating) zincirleme HTTP istekleriyle backend'de dinamik olarak yapılır, Puppeteer harvester'a ihtiyaç duymaz.

### C. fetch-fifa.js (FIFA)
1. **Ekstra Parametreler:** `variant = "resale"`, `productId` (cache'lenmiş productId), `dbEventName = null`, `_sharedData = null`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchFIFA({ ... })` olarak çağrılır.
3. **minSeats Uygulaması:** Fiziksel koltuk pozisyon bilgisi API'den dönmediği için konum bazlı ardışıklık doğrulaması **yapılamaz**. Bunun yerine, bilet kategorilerindeki (`priceRangeCategories`) toplam kullanılabilir resale koltuk sayısı (`availabilityResale`) doğrudan `minSeats` değeri ile karşılaştırılır (kategori stok adedi >= minSeats ise bilet var kabul edilir).
4. **Grouped Execution:** Evet. `eventId` bazında gruplanır. İlk sorgu tam API çağrısı yapar (harvester çerez senkronizasyonu vb.), sonraki sorgular `_sharedData` üzerinden HTTP yapmadan in-memory çalışır.
5. **Ekstra Return Alanları:** `_fifaAvail403: boolean` (403 DataDome engeline takılma durumunu belirtir), `_extractedProductId`, `_sharedPayload` (`{ data, productId, eventName, eventDate }`).
6. **Özel Davranışlar:** Çok katı DataDome koruması altındadır. Puppeteer tabanlı çalışan `fifa-harvester.js` daemon'ı tarafından üretilen ve `fifa-cookies.json` dosyasına yazılan güncel oturum çerezlerini ve User-Agent bilgisini kullanır. Minimum 15 saniyelik sorgu aralığı zorunluluğu vardır.

### D. fetch-fr.js (FR)
1. **Ekstra Parametreler:** `seanceId = null`, `eventUrl = null`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchFR({ ... })` şeklinde çağrılır.
3. **minSeats Uygulaması:** Available koltuklar `blockName + rowName` bazında gruplanır, her satırdaki koltuklar `seatNum` değerlerine göre sıralanır ve sliding window ile ardışık (`seatNum` farkı 1 olan) koltuklar aranır.
4. **Grouped Execution:** Evet, ancak in-memory grouped execution şeklinde değil; scheduler'da `eventId + seanceId` (veya seans yoksa `eventDate`) bazında gruplanır ve sequential (sıralı) çalıştırılır. İlk sorgu heavy API çağrılarını yapıp `frCache`'e kaydeder, sonraki sorgular 30 saniyelik TTL ile bu cache'ten faydalanarak HTTP yükünü sıfıra indirir.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** Akamai koruması altındadır. Puppeteer tabanlı `fr-harvester.js` daemon'ı tarafından sürekli güncellenen çerezleri (`fr-cookies.json`) ve User-Agent bilgisini kullanır.

### E. fetch-uk.js (UK)
1. **Ekstra Parametreler:** `sectionsToCheck` (virgülle ayrılmış array olarak verilir, ortak `section` parametresi yerine kullanılır).
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchUK({ eventId, sectionsToCheck, maxPrice })` olarak çağrılır.
3. **minSeats Uygulaması:** Desteklemez. Biletlerin satır ve koltuk numaraları API yanıtında yer almaz, bu yüzden ardışıklık doğrulaması yapılamaz.
4. **Grouped Execution:** Desteklemez. Her sorgu ayrı olarak tekil çalışır.
5. **Ekstra Return Alanları:** `foundSections` (en ucuz biletlerin bulunduğu bölümler listesi).
6. **Özel Davranışlar:** Ticketmaster Quickpicks API'sini pagination ile tarar. Akamai banlanmasını önlemek için istekler arasında jitter/delay mekanizması barındırır.

### F. fetch-mx.js (MX)
1. **Ekstra Parametreler:** `sectionsToCheck` (virgülle ayrılmış array olarak verilir, ortak `section` parametresi yerine kullanılır).
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchMX({ eventId, sectionsToCheck, minSeats, maxPrice })` olarak çağrılır.
3. **minSeats Uygulaması:** API çağrısı yapılırken istek parametresi olarak `qty = minSeats` (veya GA/floor alanlar için `qty = 1`) gönderilir. API'nin bu adette bilet döndürmesi durumunda bilet var kabul edilir. Fetcher bünyesinde konum bazlı ardışıklık analizi yapılmaz.
4. **Grouped Execution:** Desteklemez. Her sorgu tekil çalışır.
5. **Ekstra Return Alanları:** `foundSections` (array olarak).
6. **Özel Davranışlar:** Alfanümerik event ID yapısını destekler. quickpicks pagination yapısını kullanır. Manifest'ten floor haritasını (`GA` alanlar) çekerek bilet adet gereksinimini dinamik olarak yönetir.

### G. fetch-de.js (DE) / EU Map-Based Scrapers (DE, ES, NL, BE, SE, CH, PL)
1. **Ekstra Parametreler:** Yok.
2. **Çağrılma Mekanizması:** Üretim ortamında scheduler (`runQueryGroup.js` veya tekli sorguda `runQuery.js`) doğrudan HTTP API isteği atarak harita verisini çeker ve [evaluateAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/evaluateAvailability.js) modülünü çağırarak in-memory değerlendirme yapar. fetcher dosyası bağımsız testler için mevcuttur.
3. **minSeats Uygulaması:** [evaluateAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/evaluateAvailability.js) içindeki `hasConsecutiveSeats()` fonksiyonu ile row'lardaki koltukların `position` numaralarına göre sıralanıp sliding window ile doğrulanmasıyla yapılır.
4. **Grouped Execution:** Evet, `eventId + domain` bazında gruplanır. `runQueryGroup.js` tek HTTP isteği ile tüm kardeş sorguları (farklı section/maxPrice vb.) aynı anda in-memory değerlendirir.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** `.env` dosyası içindeki domain spesifik çerezleri (`TM_DE_COOKIE`, `TM_ES_COOKIE` vb.) kullanır. Fiyat listesini dinamik olarak event sayfasındaki `__NEXT_DATA__` bloğundan `priceMapFetcher.js` ile çeker.

### H. fetch-hu.js (HU)
1. **Ekstra Parametreler:** Yok.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchHU({ eventId, section, minSeats, maxPrice })` şeklinde çağrılır.
3. **minSeats Uygulaması:** `row.name` veya `row.local_id` bazında gruplanan koltuklar `parseInt(seat.name, 10)` ile sayıya dönüştürülüp sıralanır. `hasConsecutiveSeats()` helper'ı ile ardışıklık doğrulanır.
4. **Grouped Execution:** Desteklemez. Tekil çalışır.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** Macaristan Funcode (`HU`) platformunu hedefler. Akamai korumasını aşmak için standard `axios` yerine `got-scraping` kütüphanesini kullanır. Çerezler `huCookieProvider.js` üzerinden taze tutulur. Event detaylarını (`priceMap` ve `totalStock`) tekil sorgu ömrü boyunca önbelleğe alır.

### I. fetch-ticketone.js (TICKETONE)
1. **Ekstra Parametreler:** `eventUrl`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchTicketOne({ eventId, section, minSeats, maxPrice, eventUrl })` şeklinde çağrılır.
3. **minSeats Uygulaması:**
   - **Full Mode (Seatmap API):** Koltuklar `seatNum` / `position` değerlerine göre sıralanıp `hasConsecutiveSeats()` ile ardışıklık doğrulanır.
   - **Lite Mode (Sayfa Seviyesi):** Konum doğrulaması yapılmaz, sadece kategori stok miktarı kontrol edilir.
4. **Grouped Execution:** Desteklemez. Tekil çalışır.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** İtalya TicketOne platformunu hedefler. `ticketoneTokenProvider.js` ile OAuth/API oturum token'ları yönetilir. Ağır istek yükünü önlemek için venue şemalarını `venueSectionCache.js` dosya önbelleğine alır.

### J. fetch-it.js (IT)
1. **Ekstra Parametreler:** `eventUrl`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchIT({ eventId, section, minSeats, maxPrice, eventUrl })` şeklinde çağrılır. Eğer `eventId` sayısal (numeric) ise otomatik olarak `fetchITShop`'a delege eder.
3. **minSeats Uygulaması:** Koltuklar row bazında gruplanır, seat number bilgisine göre `hasConsecutiveSeats()` ile ardışıklık doğrulanır.
4. **Grouped Execution:** Desteklemez. Tekil çalışır.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** Standart Ticketmaster IT platformu için best-seats ve map API'lerini sorgular. API istekleri arasında banlanmayı önlemek için 3 saniyelik zorunlu delay/bekleme barındırır.

### K. fetch-it-shop.js (IT Shop)
1. **Ekstra Parametreler:** `eventUrl`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) veya `fetchIT` içinden `fetchITShop({ eventId, section, minSeats, maxPrice, eventUrl })` şeklinde çağrılır. Eğer eventUrl `/tickets/` içeriyorsa otomatik olarak HTML parsing moduna (`fetchITShopFromHTML`) geçer.
3. **minSeats Uygulaması:**
   - **API Modu:** API yanıtındaki `idSeatNext` pointer (göstergeç) zincirleri takip edilir. Aynı sıradaki koltuklar `idSeatNext` üzerinden birbirine bağlıysa ve zincir boyutu >= `minSeats` ise ardışıklık sağlanmış kabul edilir.
   - **HTML Modu:** Koltuk konum bilgileri olmadığından ardışıklık doğrulanmaz, sadece kategori bazında stok adedi kontrol edilir.
4. **Grouped Execution:** Desteklemez. Tekil çalışır.
5. **Ekstra Return Alanları:** Yok.
6. **Özel Davranışlar:** Sayısal product/event ID'leri ile çalışır. Puppeteer tabanlı `shop-harvester.js` daemon'ı tarafından üretilen ve `shop-it-cookies/` dizinine yazılan çerezleri kullanır. Incapsula JS challenge engellerine karşı gelişmiş hata/blok tespiti (`isIncapsulaResponse`) içerir.

### L. fetch-stdefrance.js (STDEFRANCE)
1. **Ekstra Parametreler:** `dbEventName = null`, `_sharedData = null`.
2. **Çağrılma Mekanizması:** [runQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQuery.js) tarafından doğrudan `fetchStDefrance({ ... })` şeklinde çağrılır.
3. **minSeats Uygulaması:** Fiziksel koltuk pozisyon bilgisi API'den dönmediği için konum bazlı ardışıklık doğrulaması **yapılamaz**. Bunun yerine, bilet kategorileri (`priceRangeCategories`) veya bloklar (`blocks`) düzeyindeki kullanılabilir bilet sayıları (`availability`) `minSeats` ile karşılaştırılır.
4. **Grouped Execution:** Evet, fetcher düzeyinde `_sharedData` desteği vardır ancak mevcut scheduler tasarımında ([startScheduler.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/scheduler/startScheduler.js)) STDEFRANCE sorguları gruplanmadan tekil/sıralı olarak çalıştırılır.
5. **Ekstra Return Alanları:** `_sharedPayload` (`{ data, eventName, eventDate }`).
6. **Özel Davranışlar:** Stade de France bilet portalını hedefler. Puppeteer tabanlı `stdefrance-harvester.js` daemon'ı tarafından üretilen ve `stdefrance-cookies.json` dosyasına yazılan çerezleri kullanır. Category-level ve block-level (örn. D1, E10 gibi spesifik bloklar) olmak üzere iki farklı eşleştirme modu barındırır.

---

## 9. İkinci El (Secondary) Site Entegrasyonu — Çoklu Site Mimari Kuralları

Secondary (ikinci el) bilet sorguları, birden fazla siteyi **aynı sorgu kaydı** üzerinden takip eder. Her site kendi `eventUrl` ve `section` alanlarına sahiptir. Bu bölüm, yeni bir ikinci el site eklenirken izlenmesi gereken adımları ve kuralları tanımlar.

### Temel Mimari Kural: Tek Kart, Çok Site

Aynı `orderNo` için farklı sitelerden arama yapıldığında **yeni bir sorgu oluşturulmaz**. Mevcut sorgu kaydı güncellenir ve ilgili sitenin URL/section alanları doldurulur. Bu sayede UI'da tek bir kart üzerinde tüm sitelerden gelen fiyat bilgileri gösterilir.

### Schema Konvansiyonu

`SecondaryQuery` modelindeki varsayılan `eventUrl` ve `section` alanları **Viagogo** sitesine aittir. Bu alanlar tarihsel nedenlerle isimsiz kalmıştır ancak mantıksal olarak Viagogo verisidir.

Yeni site eklerken şu konvansiyona uyulmalıdır:

```
// Viagogo (varsayılan site)
eventUrl                String       // Viagogo event URL
section                 String?      // Viagogo aranan section adı
viagogoPrice            Int?         // Viagogo en ucuz fiyat (EUR cents)
viagogoCurrency         String?      // Viagogo orijinal para birimi
viagogoFoundSection     String?      // Viagogo bulunan spesifik bölüm adı
viagogoPlacesCount      Int?         // Viagogo section bilet sayısı
viagogoTotalPlacesCount Int?         // Viagogo toplam bilet sayısı
viagogoError            String?      // Viagogo hata mesajı (varsa)

// StubHub
stubhubEventUrl         String?      // StubHub event URL
stubhubSection          String?      // StubHub aranan section adı
stubhubPrice            Int?         // StubHub en ucuz fiyat (EUR cents)
stubhubCurrency         String?      // StubHub para birimi ("EUR")
stubhubFoundSection     String?      // StubHub bulunan spesifik bölüm adı
stubhubPlacesCount      Int?         // StubHub section bilet sayısı
stubhubTotalPlacesCount Int?         // StubHub toplam bilet sayısı
stubhubError            String?      // StubHub hata mesajı (varsa)

// Diğer Siteler (Gigsberg, Vivid, Ticombo, vb.)
<site>EventUrl          String?      // Event URL
<site>Section           String?      // Aranan section adı
<site>Price             Int?         // En ucuz fiyat (EUR cents)
<site>Currency          String?      // Para birimi
<site>FoundSection      String?      // Bulunan spesifik bölüm adı
<site>PlacesCount       Int?         // Section bilet sayısı
<site>TotalPlacesCount  Int?         // Toplam bilet sayısı
<site>Error             String?      // Hata mesajı (varsa)
```

### Yeni Secondary Site Ekleme Adımları

Yeni bir ikinci el site eklerken aşağıdaki dosyalar güncellenir:

| # | Dosya | Değişiklik |
|---|-------|-----------|
| 1 | `prisma/schema.prisma` | `<site>EventUrl`, `<site>Section`, `<site>Price`, `<site>Currency`, `<site>FoundSection` alanları ekle |
| 2 | `getNextSecondaryQuery.js` → `SITE_FIELDS` | `{ urlField, sectionField, priceField, currencyField, foundSectionField }` kaydı ekle |
| 3 | `runSecondaryQuery.js` | `siteConfig.foundSectionField` kaydet ve `bestSite` kazandığında `foundSection` güncelle |
| 4 | `secondary.routes.js` → POST `/queries` | URL tespiti ve create/update mantığına site ekle |
| 5 | `start.js` | Terminal menüsüne scheduler seçeneği ekle |
| 6 | `index.js` | `startSecondaryScheduler("<site>", 15000)` ekle |
| 7 | `SecondaryCard.jsx` | Logo, Label, Link, `requestedSection` ve `displayFoundSection` mantığına site ekle |

### Multisection ve `foundSection` Davranış Kuralları

- **En Ucuz İlanın Bölümü (Cheapest Listing Section):** Kullanıcı çoklu bölüm araması yapsa bile (`"104, 105, 106"`), secondary fetcher'lar `foundSection` alanına stadyumdaki tüm eşleşen bölüm isimlerini DEĞİL, **en ucuz biletin bulunduğu spesifik bölümün adını (`bestMatch.section`)** yazmalıdır.
- **Dinamik Kart Gösterimi:** `SecondaryCard.jsx` bileşeni minimum fiyat hangi siteden geldiyse (`bestSite`), kart üzerindeki **ARANAN** alanında o sitenin `requestedSection` bilgisini, **BULUNAN** alanında ise o sitenin `displayFoundSection` bilgisini gösterir.

### İlgili Dosyalar
- [fetchViagogoAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchViagogoAvailability.js): Viagogo kullanılabilirlik ve toplam fiyat hesaplama
- [fetchStubhubAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchStubhubAvailability.js): StubHub kullanılabilirlik ve toplam fiyat hesaplama
- [getNextSecondaryQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/scheduler/getNextSecondaryQuery.js): `SITE_FIELDS` registry
- [runSecondaryQuery.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/scheduler/runSecondaryQuery.js): Fetcher registry + fiyat birleştirme + siteFoundSection güncelleme
- [secondary.routes.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/routes/secondary.routes.js): POST `/queries` upsert mantığı

