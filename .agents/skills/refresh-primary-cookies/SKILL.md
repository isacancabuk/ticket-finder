---
name: refresh-primary-cookies
description: >-
  Detect and refresh expired Ticketmaster Primary cookies in backend/PrimaryCookies.env using Chrome DevTools via the browser subagent.
  Use when Primary lanes fail with 403 / block responses or when the user triggers the Primary cookie refresh protocol
  (e.g., "Primary cookie yenileme protokolünü gerçekleştir", "cookieler patladı", "PrimaryCookies.env güncelle",
  TM_DE_COOKIE through TM_MX_COOKIE).
---

# Primary Ticketmaster Cookie Yenileme Rehberi

Primary taraftaki EU Map (`DE`, `ES`, `NL`, `PL`, `BE`, `SE`, `CH`, `AT`, `DK`, `CZ`, `AE`, `FI`), `UK`, `AU` ve `MX` lane'leri statik oturum cookie'leri kullanır. Süreleri dolduğunda lane loglarında `403` / `BLOCK: API returned 403 / block response` hatası görülür.

## Güncellenecek Dosya ve Anahtarlar

- **Hedef dosya:** [backend/PrimaryCookies.env](../../../backend/PrimaryCookies.env)
- **Yükleyici:** [backend/src/loadEnv.js](../../../backend/src/loadEnv.js) (`PrimaryCookies.env` dosyasını `override: true` ile okuyup `.env` içindeki aynı anahtarları ezer; dosya `.gitignore` içindedir).
- **Standart yenilenecek 15 anahtar:**

| Key | Site | Hedef Network İsteği (`Request Headers -> cookie`) |
| :--- | :--- | :--- |
| `TM_DE_COOKIE` | `ticketmaster.de` | `availability.ticketmaster.de/api/v2/TM_DE/availability/{eventId}` |
| `TM_ES_COOKIE` | `ticketmaster.es` | `availability.ticketmaster.es/api/v2/TM_ES/availability/{eventId}` (staticMap ise `/api/ticketselection/{eventId}`) |
| `TM_NL_COOKIE` | `ticketmaster.nl` | `availability.ticketmaster.nl/api/v2/TM_NL/availability/{eventId}` |
| `TM_PL_COOKIE` | `ticketmaster.pl` | `availability.ticketmaster.pl/api/v2/TM_PL/availability/{eventId}` |
| `TM_BE_COOKIE` | `ticketmaster.be` | `availability.ticketmaster.be/api/v2/TM_BE/availability/{eventId}` (staticMap ise `/api/ticketselection/{eventId}`) |
| `TM_SE_COOKIE` | `ticketmaster.se` | `availability.ticketmaster.se/api/v2/TM_SE/availability/{eventId}` |
| `TM_CH_COOKIE` | `ticketmaster.ch` | `availability.ticketmaster.ch/api/v2/TM_CH/availability/{eventId}` (staticMap ise `/api/ticketselection/{eventId}`) |
| `TM_AT_COOKIE` | `ticketmaster.at` | `availability.ticketmaster.at/api/v2/TM_AT/availability/{eventId}` |
| `TM_DK_COOKIE` | `ticketmaster.dk` | `availability.ticketmaster.dk/api/v2/TM_DK/availability/{eventId}` |
| `TM_CZ_COOKIE` | `ticketmaster.cz` | `availability.ticketmaster.cz/api/v2/TM_CZ/availability/{eventId}` |
| `TM_AE_COOKIE` | `ticketmaster.ae` | `availability.ticketmaster.ae/api/v2/TM_AE/availability/{eventId}` |
| `TM_FI_COOKIE` | `ticketmaster.fi` | `availability.ticketmaster.fi/api/v2/TM_FI/availability/{eventId}` |
| `TM_UK_COOKIE` | `ticketmaster.co.uk` | `www.ticketmaster.co.uk/api/quickpicks/{eventId}/list` |
| `TM_AU_COOKIE` | `ticketmaster.com.au` | `www.ticketmaster.com.au/api/quickpicks/{eventId}/list` |
| `TM_MX_COOKIE` | `ticketmaster.com.mx` | `www.ticketmaster.com.mx/api/quickpicks/{eventId}/list` |

- Dosyadaki `#` yorum satırlarına ve kullanıcı ayrıca istemedikçe `TM_IT_COOKIE` ile `HUNGARY_COOKIE` satırlarına **dokunma**.

---

## Ön Koşul: Tarayıcı Bağlantısı ve Güvenlik Kuralları

1. Tüm tarayıcı işlemlerini `browser` subagent'ı ile yap (`curl` veya script ile web sayfalarını açmaya çalışma).
2. Eğer `browser` subagent `DevToolsActivePort` bulunamadı (`ENOENT: .../Google/Chrome/DevToolsActivePort`) hatası dönerse kullanıcıdan şunları iste:
   - Google Chrome'u varsayılan profille açması,
   - `chrome://inspect/#remote-debugging` adresini açıp **Allow remote debugging for this browser instance** seçeneğini işaretlemesi (varsa onay penceresine izin vermesi).
   - Kullanıcı hazır dediğinde yeni subagent açmak yerine mevcut idle subagent'a `send_message` ile devam et.
3. **Anti-bot / CAPTCHA kuralı:** Hiçbir CAPTCHA, "Verify you are human", Queue-it bekleme odası veya bot doğrulamasını aşmaya/çözmeye çalışma. Böyle bir ekran çıkarsa o domainde dur ve kullanıcının görünür Chrome penceresinde tamamlamasını bekle. (Standart GDPR/OneTrust çerez onay banner'ı kabul edilebilir.)

---

## Adım 0: Bozuk Cookie'leri Tespit Et (Tek Seferde Başlat)

Kullanıcı *"Primary cookie yenileme protokolünü gerçekleştir"* veya benzeri bir komut verdiğinde soru sormadan doğrudan şu sırayı işlet:

1. Önce mevcut cookie'lerden hangilerinin bozuk (`ok=false` / `403`) olduğunu tespit et:
   ```bash
   node .agents/skills/refresh-primary-cookies/scripts/verify-cookies.mjs
   ```
   *(Varsayılan test etkinliklerinden biri artık kapanmış/404 dönüyorsa Adım 1'de güncel `eventId` alıp `--events` ile geç.)*
2. Yalnızca `ok=false` dönen domain'leri hedef listeye al (`ok=true` dönenleri — ör. genelde sağlam kalan `MX`'i — gereksiz yere Chrome'da açma; kullanıcı özellikle tümünü istemedikçe sadece bozuk olanları yenile).

---

## Adım 1: Etkinlik Linklerini Bulma (ve Bulamama Durumu)

1. `browser` subagent'ına `https://ticket-finder-alpha.vercel.app` (Primary sekmesi) sayfasını açtır.
2. Her hedef domain (`DE`, `ES`, `NL`, `PL`, `BE`, `SE`, `CH`, `AT`, `DK`, `CZ`, `AE`, `FI`, `UK`, `AU`, `MX`) için aktif en az 1 etkinlik URL'si (`eventUrl`) ve `eventId` toplat (UI kart linklerinden veya `/api/queries` network yanıtından).
3. **Eğer canlı sitede bir ülke için etkinlik yoksa veya etkinlik açılamıyorsa:**
   - Bölge filtresinde `0` sorgu görünüyorsa (ör. `PL`, `BE`, `CH` zaman zaman boş olabilir) **veya** listedeki etkinlik `"Tickets are currently unavailable"` uyarısı verip `availability`/`quickpicks` isteği atmıyorsa:
   - `browser` subagent doğrudan ilgili ülkenin ana sayfasına gider (ör. `https://www.ticketmaster.pl/`, `https://www.ticketmaster.be/`, `https://www.ticketmaster.ch/`), satışı aktif olan herhangi bir yaklaşan etkinlik sayfasını açar ve koltuk haritası / bilet listesi yüklenince hedef isteği yakalar.

---

## Adım 2: Tam `Cookie` Header'ını Yakalama

1. Önce tek bir domain üzerinde (ör. `DE`) pilot test yap: etkinlik sayfasını aç, hedef `availability` isteğinin HTTP `200` döndüğünü ve `Request Headers` altındaki `cookie` değerinin tam okunabildiğini doğrula. Pilot başarılıysa kalan 8 domaini sırayla aç.
2. **Önemli:** `document.cookie` **kullanma** (`SID`, `tmpt`, `eps_sid` gibi `HttpOnly` veya alt-domain cookie'leri eksik kalır). Doğrudan DevTools Network isteğinin `Request Headers -> cookie` header'ının tamamını al.
3. **Kesilme kontrolü:** Subagent mesajı uzun cookie'lerde `<truncated ... bytes>` ile kesilebilir. Kopyalamadan önce mutlaka subagent'ın `transcript_full.jsonl` veya ilgili step `output.txt` dosyasından tam, kesilmemiş `cookie:` satırını doğrula.

---

## Adım 3: `backend/PrimaryCookies.env` Dosyasını Güncelleme

1. Her cookie değerinde çift tırnak (`"`), satır sonu (`\r`, `\n`) veya ters eğik çizgi (`\`) bulunmadığını kontrol et.
2. Sadece hedef `TM_<REGION>_COOKIE="..."` satırlarını güncelle; yorumları, `TM_IT_COOKIE` ve `HUNGARY_COOKIE` satırlarını koru. Uzun base64/consent string'lerinde tek karakter hatası yapmamak için düzenlemeyi `node` script'i ile yap ve `dotenv` round-trip eşleşmesini kontrol et.

---

## Adım 4: Doğrulama

Dosyayı güncelledikten sonra aşağıdaki script'i her domainde kullanılan gerçek `eventId`'lerle çalıştır (script `backend/src/loadEnv.js` üzerinden `PrimaryCookies.env`'yi yükleyip `axios` ile canlı endpoint testi yapar):

```bash
node .agents/skills/refresh-primary-cookies/scripts/verify-cookies.mjs \
  --events DE=<id>,ES=<id>,NL=<id>,PL=<id>,BE=<id>,SE=<id>,CH=<id>,AT=<id>,DK=<id>,CZ=<id>,AE=<id>,FI=<id>,UK=<id>,AU=<id>,MX=<id>
```

Beklenen çıktı: tüm anahtarlar için `ok=true`, `BID=true`, `SID=true`, `tmpt=true`, availability/quickpicks `200`, manifest `200` ve en sonda `ALL_OK=true`.

> **Not:** `ES`, `BE` veya `CH` etkinliği `staticMap` ise `availability` yerine `https://availability.ticketmaster.{tld}/api/ticketselection/{eventId}?subChannelId=1` endpoint'i kullanılabilir; script bunu fallback olarak otomatik kontrol eder.

---

## Adım 5: Kullanıcıya Sonraki Adımı Hatırlat

Güncelleme ve doğrulama bittikten sonra kullanıcıya:
- Güncel `backend/PrimaryCookies.env` dosyasını Mac mini sunucusundaki `~/ticket-finder/backend/PrimaryCookies.env` konumuna (TeamViewer vb. ile) aktarmasını söyle (`nodemon` dosyayı izlediği için lane'ler otomatik yeniden başlar).
- Kullandığı etkinlik kaynaklarını ve tüm domainlerin doğrulama sonuçlarını özetle.
