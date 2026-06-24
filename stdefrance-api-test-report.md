# Stade de France (SecuTix) — Availability API Test Raporu

Bu rapor, Stade de France bilet satış sitesinin (`billets.stadefrance.com`) SecuTix altyapısı üzerinde yer alan `seatmap/availability` API endpoint'inin çalışıp çalışmadığını doğrulamak amacıyla gerçekleştirilen testlerin analizidir.

Test scripti `/Users/isacancabuk/ticketmasteruk/backend/stdefrance-api-test.js` başarıyla çalıştırılmış ve elde edilen ham sonuçlar `stdefrance-api-test-results-1782300123586.json` dosyasına kaydedilmiştir.

---

## 1. Cookie Analizi

Sayfaya tarayıcı ile gidildiğinde toplam **15 adet cookie** başarıyla toplanmıştır. 

### Toplanan Kritik Cookie'ler:
* **`SERVERID-BE-INTERNET`**: SecuTix yük dengeleyici (Load Balancer) oturumunu belirler.
* **`datadome`**: DataDome bot koruma cookie'si. API çağrılarında 403 almamak için zorunludur.
* **`STX_SESSION`**: SecuTix kullanıcı oturum ID'si.
* **`PKP_ID`**: SecuTix sepet/checkout ana oturum belirteci.
* **`CACHE_PKP_TOKEN`**: SecuTix oturum önbellek belirteci.
* **`AcpAT-v3-q-SESDF`**: Stade de France (SESDF) kurumu için SecuTix OAuth/API yetkilendirme token'ı.

### FIFA Shop ile Karşılaştırma:
FIFA Shop ile karşılaştırıldığında cookie yapısı neredeyse **birebir aynıdır**.
* **Fark 1 (Bot Koruması)**: FIFA Shop hem **Akamai** (`ak_bmsc`, `bm_sz`, `_abck`) hem de **DataDome** kullanırken, Stade de France **sadece DataDome** korumasına sahiptir. Bu durum, Stade de France'ın bypass edilmesini daha az karmaşık hale getirmektedir.
* **Fark 2 (Token Suffix)**: Yetkilendirme token'ı FIFA Shop'ta `AcpAT-v3-11-FWC26-Shop` iken, Stade de France'ta kurum koduyla ilişkili olarak `AcpAT-v3-q-SESDF` ismini almaktadır.
* **Sonuç**: API isteklerini yetkilendirmek için gerekli hiçbir cookie eksik değildir. Harvester ile toplanan cookie'ler API isteklerinde kullanılabilir.

---

## 2. API Endpoint Sonuçları

Dört farklı endpoint varyasyonu hem **tarayıcı içi (browser-fetch)** hem de **sunucu taraflı (got-scraping)** olarak test edilmiştir:

| Test Senaryosu | HTTP Status | Latency (Browser) | Latency (got-scraping) | Sonuç / Hata Mesajı |
| :--- | :---: | :---: | :---: | :--- |
| **withPriceRange=true** (Headersız) | 400 | 217ms | 540ms | `Missing/incorrect context header X-Secutix-Host` |
| **withPriceRange=false** (Headersız) | 400 | 314ms | 308ms | `Missing/incorrect context header X-Secutix-Host` |
| **no secure prefix** (Headersız) | 400 | 227ms | 385ms | `Missing/incorrect context header X-Secutix-Host` |
| **X-Secutix-Host header ekli** | **200 (OK)** | **305ms** | **357ms** | **Başarılı JSON Yanıtı (6747 bilet)** |

### Başarılı API Yanıtı Veri Özeti (Stok Adetleri):
`X-Secutix-Host: billets.stadefrance.com` header'ı eklendiğinde API başarıyla **200 OK** dönmüş ve tüm blokların detaylı stok bilgisini içeren JSON yapısını vermiştir:

* **Gold** (ID: `10229911302942`): 12 block genelinde **124 bilet**
* **Category 1** (ID: `10229911302950`): 33 block genelinde **2572 bilet**
* **Category 2** (ID: `10229911302951`): 11 block genelinde **133 bilet**
* **Category 3** (ID: `10229911302941`): 11 block genelinde **181 bilet**
* **Catégorie 4** (ID: `10229911302943`): 8 block genelinde **97 bilet**
* **Gold Pitch** (ID: `10229911302946`): Bloksuz (Pelouse) **749 bilet**
* **Pitch** (ID: `10229911302935`): Bloksuz (Pelouse) **2891 bilet**
* **Toplam Müsait Bilet**: **6747 bilet**

---

## 3. Browser-fetch vs got-scraping Karşılaştırması

* **Fonksiyonel Fark**: Hiçbir fark yoktur. Her iki yöntem de tam olarak aynı boyutta (10,759 bytes) ve aynı içeriğe sahip JSON verisi döndürmüştür.
* **Performans**: Browser-fetch ortalama **305ms**, got-scraping ise **357ms** sürmüştür. İki yöntem de son derece hızlıdır.
* **Anlamı**: Bu sonuç, tarayıcıyı sadece bir kez cookie toplamak amacıyla ayağa kaldırmamızın yeterli olduğunu gösterir. Bilet stoklarını taramak için arka arkaya yapılacak API çağrılarını sunucu tarafında hafif (lightweight) `got-scraping` istekleriyle gerçekleştirebiliriz.

---

## 4. HTML Parse Sonuçları (Yaklaşım 1)

HTML sayfasından başarıyla parse edilen veriler şunlardır:
* **Event Metadata**: Etkinlik Adı: *JAŸ-Z 30 - 10 septembre 2026*, Tarih: *2026-09-10T19:00:00Z*, Mekan: *Stade de France*, Fiyat Aralığı: *73.00 - 216.00 EUR*.
* **CSRF Token**: `3eef0267-c8a9-4707-a333-d4f47edd7561`
* **Kategori Fiyatları**: Millicent cinsinden fiyatlar (Ör. Gold: `216000`, Cat1: `161000`).
* **Dropdown Blok Listesi**: Preferred Areas dropdown'larında listelenen bloklar (Ör. Category 1 için 22 adet blok).

### HTML Parse Sınırlılıkları (API ile Karşılaştırma):
1. **Stok Sayıları Eksik**: HTML üzerinde sadece blokların isimleri yer alır, o blokta veya kategoride kaç bilet kaldığı bilgisi **asla bulunmaz**.
2. **Eksik Blok Bilgisi**: HTML dropdown'larında Category 1 için **22 blok** listelenirken, API yanıtında **33 blokta** aktif bilet olduğu görülmüştür. Benzer şekilde Gold için HTML'de **4 blok** varken, API'de **12 blok** görünmektedir. Sunucu tarafı HTML dropdown'ını kullanıcıya basitleştirmek için filtrelemekte veya sınırlandırmaktadır; API ise gerçek envanterin tamamını açığa çıkarmaktadır.
3. **Genel Giriş Alanları (Pitch/Pelouse)**: HTML'de Pitch için sadece kapı girişleri listelenir, sayı alınamaz. Gold Pitch için ise dropdown tamamen boştur. API ise buralarda sırasıyla **2891** ve **749** bilet olduğunu doğrudan göstermektedir.

---

## 5. Karar ve Öneri

> [!IMPORTANT]
> **KARAR**: **Yaklaşım 2 (API Entegrasyonu) kesinlikle uygulanabilir ve birincil yöntem olmalıdır.**

### API Çalışma Koşulları:
* **Endpoint**: `GET https://billets.stadefrance.com/tnwr/v1/secure/seatmap/availability`
* **Gerekli Parametreler**:
  * `perfId`: `10229913760961` (Performans ID)
  * `productId`: `10229913747730` (Ürün ID)
  * `isSeasonTicketMode`: `false`
  * `withPriceRange`: `true`
* **Zorunlu Header**: `"X-Secutix-Host": "billets.stadefrance.com"`
* **Bot Koruması Bypass**: İstek atılırken geçerli `datadome` cookie'si ve SecuTix session cookie'leri (`STX_SESSION`, `PKP_ID`, `CACHE_PKP_TOKEN`, `AcpAT-*`) gönderilmelidir.

---

## 6. Sonraki Adımlar (Scraper Entegrasyonu)

Stade de France scraper'ının yazımı için FIFA Shop entegrasyonu (`fetch-fifa-shop.js`) örnek alınarak şu mimari kurulmalıdır:

1. **Cookie Harvester**:
   * Puppeteer ile periyodik olarak (veya DataDome 403 aldığında tetiklenecek şekilde) `https://billets.stadefrance.com/selection/event/date?productId={productId}` adresine gidilir.
   * DataDome challenge çıkarsa çözülür, ardından `page.cookies()` ile cookie'ler çekilir ve JSON dosyasına/belleğe kaydedilir.
2. **API Scraper (got-scraping)**:
   * Kaydedilen cookie'ler ve `"X-Secutix-Host": "billets.stadefrance.com"` header'ı kullanılarak availability API'ye `got-scraping` ile istek atılır.
   * Gelen JSON yanıtındaki `priceRangeCategories` dizisi parse edilir.
   * `areaBlocksAvailability` objesi okunarak her bir blok ID'sine karşılık gelen `availability` sayısal değeri veri tabanına işlenir.
3. **Hata Yakalama (DataDome Tetikleyici)**:
   * API isteği HTTP 403 (veya DataDome korumalı sayfa içeriği) döndüğünde, otomatik olarak Cookie Harvester tetiklenerek güncel cookie seti alınmalıdır.
