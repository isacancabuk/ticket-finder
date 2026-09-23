# 📋 Header Inputs Specification (İlan Fiyatlandırma Sayfası)

Bu doküman, bilet ilan fiyatlandırma (pricing helper) sayfasının **Header (Input Girişi)** bölümünün teknik ve fonksiyonel gereksinimlerini belirlemek amacıyla hazırlanmaktadır.

---

## 1. Genel Amaç ve Kapsam
Bu bileşen, kullanıcının fiyatlandırma analizi yapmak istediği etkinliğe ve bilet detaylarına ait girdileri toplar.

---

## 2. Girdi Akışı: Multi-Step Form (Stepper / Wizard) Mimarisi

Primary ve Secondary sayfalarındaki tek parça form yapısının aksine; ilan fiyatlandırma süreci **Multi-Step Form (Stepper / Wizard)** mimarisiyle kurgulanacaktır.

Kullanıcı tüm girdileri tek seferde girmek yerine, her aşamada o adıma odaklanmış bir karar veya birbiriyle ilişkili bir ya da birden fazla girdi ekranıyla karşılaşır. İlerleme çubuğu (Stepper) ile adımlar arası geçiş sağlanır; yeni ilan girişinde doğrusal (sıralı), düzenleme modunda ise hedefe yönelik esnek geçiş desteklenir.

### Bu Mimarinin Sağlaması Gereken Karakteristik Özellikler:
1. **İlerleme Göstergesi (Stepper / Progress Indicator):** Kullanıcının hangi adımda olduğunu, tamamlanan aşamaları ve kalan adımları açıkça gösteren interaktif üst navigasyon göstergesi.
2. **Ayrık Adım Görünümü (Step Views / Stages):** Her aşamada yalnızca ilgili adıma ait girdiler veya seçim kartları ekrana gelir; karmaşıklık ve zihinsel yük (cognitive load) en aza indirilir.
3. **Navigasyon ve Geçiş Kontrolleri (İleri / Geri):** Kullanıcı dilediğinde önceki adıma dönüp seçimini revize edebilmeli (`Geri`), geçerli adımın validasyonu sağlandığında bir sonrakine geçebilmelidir (`İleri / Devam Et`).
4. **Moda Göre Esnek Akış (Linear vs. Targeted Flow):**
   - **Yeni İlan (`create`):** 1. adımdan başlayarak adım adım sırayla ilerleyen doğrusal akış.
   - **İlan Düzenleme (`edit`):** Mevcut ilan verileri yüklendikten sonra doğrudan güncellenmek istenen hedef adıma (örn. Fiyatlandırma) atlama esnekliği.
5. **Form Durumunun Korunması (State Persistence):** Adımlar arasında ileri/geri hareket edilirken önceden girilmiş hiçbir veri kaybolmamalı, form state'inde eksiksiz korunmalıdır.
6. **Global İptal ve Başa Dönüş Kontrolü (Cancel & Reset to Step 0):** Kullanıcı hangi adımda olursa olsun, sağ üst köşede konumlanan "İptal Et" (veya "Vazgeç") butonuna tıklayarak devam eden süreci sonlandırabilmeli, geçici form girdilerini temizleyerek doğrudan **Adım 0 (2.0 İşlem Tipi Seçimi)** başlangıç ekranına geri dönebilmelidir.

---


> ### Adım Hiyerarşisi:
> - **Adım 0 (2.0):** Yeni İlan / İlan Düzenle (İşlem Tipi Seçimi - `create` / `edit`)
> - **Adım 1 (2.1):** Etkinlik Tipi Seçimi (`eventType`: Konser, Futbol)
> - **Adım 2 (2.2):** Etkinlik Seçimi (`eventName`, `eventDate`, ...)
> - **Adım 3 (2.3):** İlgili etkinliğin diğer sitelerdeki karşılığının listesi ve Onayı
> - **Adım 4 (2.4):** Kategori ve Section Seçimi (`category`, `sections`, `minSeats`)
> - **Adım 5 (2.5):** İlan Fiyat Bilgileri (`listingPrices`)
> - **Adım 6 (2.6):** Operasyonel Sorumlu / Broker Tanımı (`brooker`)

---

## 2.0 Yeni İlan / İlan Düzenle (İşlem Tipi)
Header bileşeni ilk açılışta doğrudan bu ikili seçimi sormalıdır (büyük ve belirgin seçim butonları). Bu seçim, frontend'den backend'e yapılacak işlem tipini belirler:
- **Yeni İlan:** `create` operasyonu (HTTP POST).
- **İlan Düzenle:** `edit` operasyonu (HTTP PATCH). 
 
--- 

<details>
<summary><b>💻 Backend İşlem Tipi ve İstek Ayrımı (React / JS Pseudo Code)</b></summary>

```jsx
// 1. UI State: Header üzerindeki işlem modu seçimi ("create" veya "edit")
const [mode, setMode] = useState("create");

// 2. Mod Seçimi ve Adım Yönlendirmesi
const handleSelectMode = (selectedMode) => {
  setMode(selectedMode);
  if (selectedMode === "create") {
    // Yeni İlan: Formu temizle ve Adım 1'e (2.1 Etkinlik Tipi) ilerle
    resetForm();
    nextStep();
  } else if (selectedMode === "edit") {
    // İlan Düzenle: Mevcut ilanlar arasından seçim yaptıracak modal/arama ekranını aç
    openQuerySelector();
  }
};

// 3. Action Handler: React Router action pipeline ve backend yönlendirmesi (App.jsx mimarisi)
async function handlePricingAction({ request }) {
  const formData = await request.formData();
  const intent = formData.get("_action"); // Form tetikleyicisinden gelen işlem niyeti

  // Form adımlarından toplanan ortak veri gövdesi
  const payload = {
    // Sonraki adımlarda (2.2 - 2.6) belirlenecek form parametreleri
  };

  // CREATE Akışı: Yeni ilan kaydı oluşturma (HTTP POST)
  // Veritabanında yeni bir takip kaydı açar; benzersiz ID backend tarafından tahsis edilir.
  if (intent === "create") {
    const res = await apiFetch("/api/pricing-listings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return await res.json();
  }

  // EDIT Akışı: Mevcut ilanı güncelleme (HTTP PATCH)
  // Güncellenecek ilanın referans kimliği (listingId) üzerinden kısmi mutasyon uygular.
  if (intent === "edit") {
    const listingId = formData.get("listingId");

    const res = await apiFetch(`/api/pricing-listings/${listingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return await res.json();
  }
}
```

</details>

---

### 2.0 Seçim Sonrası Frontend UI Akışı

- **Yeni İlan Seçimi (`create`):**
  - Form temizlenmiş olarak doğrudan **2.1 Etkinlik Tipi Seçimi** adımına ilerlenir.
- **İlan Düzenleme Seçimi (`edit`):**
  - Düzenleme ekranının açılabilmesi için sistemde mevcut olan ilanlar/query'ler arasından seçim yapılması istenir.
  - İlanlar arasında **Event Name** (etkinlik adı) ile arama ve hızlı filtreleme yapılır.
  - İlgili kayıt seçildiği anda mevcut veriler düzenleme formuna aktarılır (`pre-fill`).
  - Standart akışta kullanıcı doğrudan **2.5 İlan Fiyat Bilgileri** adımına yönlendirilir.
  - İhtiyaç duyulursa kullanıcı **2.4 Kategori ve Section Seçimi** adımına geçerek kategori, blok veya koltuk kriterlerinde düzenleme yapabilir.
  - Formun her adımında sağ üstte **Kaydet** butonu daima aktif ve erişilebilir olarak durur; yapılan tüm değişiklikler herhangi bir adımdan anında kaydedilebilir.

---

## 2.1 Etkinlik Tipi Seçimi (eventType)

Kullanıcı bu adımda etkinliğin türünü belirler. Sunulacak temel seçenekler **Konser** veya **Futbol** olacaktır.

### Bu Seçimin İki Temel Amacı:
1. **Kategorizasyon ve Filtreleme:** İlanların ve query'lerin tür bazında (Konser vs. Futbol) etiketlenmesini sağlayarak hem veritabanında hem de dashboard kart filtrelerinde hızlı gruplama sunmak.
2. **Arama Motoru Yönlendirmesi (Provider Routing):** Bir sonraki adım olan **2.2 Etkinlik Seçimi** aşamasında arka planda hangi arama servisinin çalışacağını belirler:
   - **Konser (`CONCERT`):** `stubhub.com` altyapısı kullanılır (Backend'deki `viagogoSearch` / `site=viagogo` servisi).
   - **Futbol (`FOOTBALL`):** `stubhub.ie` altyapısı kullanılır (Backend'deki `stubhubSearch` / `site=stubhub` servisi).

---

### UI / UX Davranışı
- Ekranda iki büyük ve görsel odaklı buton/kart yer alır (örneğin 🎵 **Konser** ve ⚽ **Futbol**).
- Kullanıcı herhangi bir seçeneğe tıkladığı anda seçim state'e işlenir ve form otomatik olarak **Adım 2 (2.2 Etkinlik Seçimi)** ekranına kayar.

---

<details>
<summary><b>💻 Etkinlik Tipi Seçimi ve Provider Yönlendirmesi (React / JS Pseudo Code)</b></summary>

```jsx
// 1. UI State: Seçilen etkinlik tipi
const [eventType, setEventType] = useState(null); // "CONCERT" | "FOOTBALL"

// 2. Etkinlik tipine göre arama sağlayıcısının belirlenmesi (Provider Routing)
const getSearchProvider = (type) => {
  if (type === "CONCERT") {
    // Konser için stubhub.com (viagogoSearch altyapısı)
    return "viagogo";
  }
  if (type === "FOOTBALL") {
    // Futbol için stubhub.ie (stubhubSearch altyapısı)
    return "stubhub";
  }
  return "viagogo"; // Varsayılan fallback
};

// 3. Tip seçimi yapıldığında sonraki adıma geçiş
const handleSelectEventType = (type) => {
  setEventType(type);
  nextStep(); // 2.2 Etkinlik Seçimi adımına ilerle
};

// 4. [Adım 2.2 Referansı] Etkinlik Arama API Çağrısı
// Seçilen türe göre doğru arama motoru dinamik olarak sorgulanır:
async function searchEvents(searchQuery) {
  const providerSite = getSearchProvider(eventType);
  
  // Backend route: GET /api/secondary/search?query=...&site=viagogo|stubhub
  const res = await apiFetch(
    `/api/secondary/search?query=${encodeURIComponent(searchQuery)}&site=${providerSite}`
  );
  return await res.json();
}
```

</details>

---

## 2.2 Etkinlik Seçimi (eventName, eventDate, ...)
Önceki adımdan seçilen event type'a göre iki farklı senaryo üzerinden değerlendirebiliriz. 

---

### 2.2.A (`eventType === "CONCERT"`) Konser Tipli Biletler İçin Etkinlik Seçimi 
Konser aramalarında backend tarafındaki `viagogoSearch.js` servisi çalışır ve doğrudan `stubhub.com` altyapısını sorgular.

> #### Arama ve Tarih Filtreleme Mekanizması
> - Kullanıcı etkinlik/sanatçı adını (örneğin `"Muse"`) girer.
> - Opsiyonel olarak başlangıç ve bitiş tarih aralığı (`dateFrom`, `dateTo`) seçilebilir.
> - Eğer tarih seçilmediyse, etkinlikler en yakın tarihten ileriye doğru kronolojik olarak sıralanır.
> - Eğer tarih aralığı girildiyse, yalnızca seçilen aralıktaki konserler filtrelenerek listelenir.

<details>
<summary><b>💻 Konser Arama ve Tarih Filtreleme API İsteği (React / JS Pseudo Code)</b></summary>

```jsx
// 1. Arama Form State'i (Adım 2.2.A)
const [searchQuery, setSearchQuery] = useState(""); // Örn: "Muse"
const [dateFrom, setDateFrom] = useState(null);     // Örn: "2026-11-01" (Opsiyonel)
const [dateTo, setDateTo] = useState(null);         // Örn: "2026-12-31" (Opsiyonel)
const [isSearching, setIsSearching] = useState(false);
const [searchResults, setSearchResults] = useState([]);

// 2. Arama Tetikleyici Fonksiyonu
const handleSearchConcerts = async () => {
  if (!searchQuery.trim()) return;

  setIsSearching(true);
  try {
    // Konser tipi için her zaman "viagogo" (stubhub.com / viagogoSearch.js altyapısı) kullanılır
    let url = `/api/secondary/search?query=${encodeURIComponent(searchQuery.trim())}&site=viagogo&page=1`;

    // Tarih aralığı opsiyoneldir; seçildiyse parametre olarak eklenir
    // Tarih seçilmezse backend etkinlikleri en yakından uzağa kronolojik olarak döner
    if (dateFrom && dateTo) {
      url += `&dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}`;
    }

    const res = await apiFetch(url);
    const data = await res.json();

    // Dönen etkinlik listesi bir sonraki listeleme parçacığına aktarılmak üzere state'e kaydedilir
    setSearchResults(data.events || []);
  } catch (error) {
    console.error("Konser arama hatası:", error);
  } finally {
    setIsSearching(false);
  }
};
```

</details>


Etkinlikler, kullanıcının görsel olarak kolayca ayırt edebilmesi ve seçim yapabilmesi için **Secondary** sayfamızdaki arama sonuçları yapısıyla birebir aynı şekilde listelenir. 
> 📌 **Geliştirici Referansı:**  
> Arama sonuçlarının listeleme ve kart render mimarisi için [`frontend/src/Secondary/SecondaryHeader.jsx`](file:///Users/isacancabuk/ticketmasteruk/frontend/src/Secondary/SecondaryHeader.jsx#L1015-L1080) içerisindeki `resultsContainer` bloğu ve ilgili [`SecondaryHeader.module.css`](file:///Users/isacancabuk/ticketmasteruk/frontend/src/Secondary/SecondaryHeader.module.css) stilleri baz alınmalıdır.

İlgili seçim yapılır eventName, eventDate, eventLocation(Şehir), eventCountry, viagogoEventUrl, viagogoEventId verileri elde edilir. Eğer eventLocation eventName içinde geçmiyorsa eventFullName değişkeni eventName + eventLocation olarak oluşturulur.

#### Etkinlik Seçimi ve `eventFullName` Türetme Kuralı
Kullanıcı listeden bir etkinliğe tıkladığında şu veriler elde edilir:
- `eventName`: Etkinlik / Sanatçı adı (Örn: `"Muse"`)
- `eventDate`: Etkinlik tarihi (`YYYY-MM-DD`, Örn: `"2026-11-24"`)
- `eventLocation` (`city`): Etkinliğin gerçekleşeceği şehir (Örn: `"Düsseldorf"`)
- `eventCountry`: Ülke kodu / bayrağı (Örn: `"DE"`)
- `viagogoEventUrl`: Temiz StubHub SEO URL'i (Örn: `https://www.stubhub.com/muse-dusseldorf-tickets-11-24-2026/event/...`)
- `viagogoEventId`: StubHub / Viagogo benzersiz etkinlik ID'si (Örn: `161354440`)

> **Önemli İsim Kuralı (`eventFullName`):**
> Kullanıcı arayüzünde ve bildirimlerde görünecek tam isim oluşturulurken; eğer şehir adı (`eventLocation`), ana etkinlik adının (`eventName`) içinde zaten geçmiyorsa, otomatik olarak `eventName + " " + eventLocation` formatına dönüştürülür.
> * Örnek 1: `eventName`: `"Muse"`, `eventLocation`: `"Düsseldorf"` $\rightarrow$ `eventFullName`: `"Muse Düsseldorf"`
> * Örnek 2: `eventName`: `"Coldplay London"`, `eventLocation`: `"London"` $\rightarrow$ Şehir zaten geçtiği için `eventFullName`: `"Coldplay London"`

#### Önizleme, Düzenleme ve Onay Aşaması
Etkinlik seçildikten sonra arayüzde bir onay kartı açılır:
- `eventFullName` ve `eventDate` alanları düzenlenebilir inputlar olarak gösterilir.
- Kullanıcı dilerse ismi özelleştirebilir (örneğin `"Muse Düsseldorf - 2. Gün"` yapabilir).
- **"Onayla ve Devam Et"** tıklandığında Adım 3'e (`category`, `sections`, `minSeats`) ilerlenir.
- **"Temizle / Değiştir"** tıklandığında seçim sıfırlanarak tekrar arama listesine dönülür.

#### Örnek Senaryo Akışı:
```text
1. "Konser" seçimi yapılır.
2. Arama kutusuna "Muse" yazılır.
   ├─ Tarih girilmediyse: Bugünden sonraki tüm Muse konserleri kronolojik listelenir.
   └─ Tarih girildiyse (örn: 2026-11-01 / 2026-11-30): Yalnızca Kasım 2026 konserleri listelenir.
3. Listeden "24.11.2026 Düsseldorf, Germany — Muse" kartına tıklanır.
   ├─ eventName: "Muse"
   ├─ eventLocation: "Düsseldorf"
   └─ eventFullName: "Muse Düsseldorf" olarak otomatik türetilir.
4. Onay Ekranı açılır:
   ├─ Etkinlik Adı: [ Muse Düsseldorf ] (Düzenlenebilir input)
   ├─ Etkinlik Tarihi: [ 2026-11-24 ] (Düzenlenebilir date input)
   └─ [Onayla ve İlerle] Butonu -> Adım 3'e (2.3 İlgili etkinliğin diğer sitelerdeki karşılığının listesi ve Onayı) yönlendirir.
```

### 2.2.B (`eventType === "FOOTBALL"`) Futbol Tipli Biletler İçin Etkinlik Seçimi
Futbol aramalarında backend tarafındaki `stubhubSearch.js` servisi çalışır ve doğrudan `stubhub.ie` altyapısını sorgular.

> #### Arama ve Tarih Filtreleme Mekanizması
> - Kullanıcı etkinlik/sanatçı adını (örneğin `"Bayern"`) girer. Bayern Münich takımının tüm maçları listelenir.
> - Opsiyonel olarak başlangıç ve bitiş tarih aralığı (`dateFrom`, `dateTo`) seçilebilir.
> - Eğer tarih seçilmediyse, etkinlikler en yakın tarihten ileriye doğru kronolojik olarak sıralanır.
> - Eğer tarih aralığı girildiyse, yalnızca seçilen aralıktaki konserler filtrelenerek listelenir.

<details>
<summary><b>💻 Futbol Arama ve Tarih Filtreleme API İsteği (React / JS Pseudo Code)</b></summary>

```jsx
// 1. Arama Form State'i (Adım 2.2.B)
const [searchQuery, setSearchQuery] = useState(""); // Örn: "Bayern" veya "Real Madrid"
const [dateFrom, setDateFrom] = useState(null);     // Örn: "2026-10-01" (Opsiyonel)
const [dateTo, setDateTo] = useState(null);         // Örn: "2026-10-31" (Opsiyonel)
const [isSearching, setIsSearching] = useState(false);
const [searchResults, setSearchResults] = useState([]);
// 2. Futbol Maçı Arama Tetikleyici Fonksiyonu
const handleSearchFootball = async () => {
  if (!searchQuery.trim()) return;
  setIsSearching(true);
  try {
    // Futbol tipi için her zaman "stubhub" (stubhub.ie / stubhubSearch.js altyapısı) kullanılır
    let url = `/api/secondary/search?query=${encodeURIComponent(searchQuery.trim())}&site=stubhub&page=1`;
    // Tarih aralığı opsiyoneldir; seçildiyse parametre olarak eklenir
    // Tarih seçilmezse backend maçları en yakından uzağa kronolojik olarak döner
    if (dateFrom && dateTo) {
      url += `&dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}`;
    }
    const res = await apiFetch(url);
    const data = await res.json();
    // Dönen maç listesi bir sonraki listeleme parçacığına aktarılmak üzere state'e kaydedilir
    setSearchResults(data.events || []);
  } catch (error) {
    console.error("Futbol maç arama hatası:", error);
  } finally {
    setIsSearching(false);
  }
};
```

</details>

---

Etkinlikler, kullanıcının görsel olarak kolayca ayırt edebilmesi ve seçim yapabilmesi için **Secondary** sayfamızdaki arama sonuçları yapısıyla birebir aynı şekilde listelenir. 

> 📌 **Geliştirici Referansı:**  
> Arama sonuçlarının listeleme ve kart render mimarisi için [`frontend/src/Secondary/SecondaryHeader.jsx`](file:///Users/isacancabuk/ticketmasteruk/frontend/src/Secondary/SecondaryHeader.jsx#L1015-L1080) içerisindeki `resultsContainer` bloğu ve ilgili [`SecondaryHeader.module.css`](file:///Users/isacancabuk/ticketmasteruk/frontend/src/Secondary/SecondaryHeader.module.css) stilleri baz alınmalıdır.


İlgili seçim yapılır eventName, eventDate, eventLocation(Şehir), eventCountry, stubhubEventUrl, stubhubEventId verileri elde edilir. Eğer eventLocation eventName içinde geçmiyorsa eventFullName değişkeni eventFullName==eventName olarak oluşturulur.

#### Etkinlik Seçimi 
Kullanıcı listeden bir etkinliğe tıkladığında şu veriler elde edilir:
- `eventName`: Etkinlik / Sanatçı adı (Örn: `"Bayern Munich vs Borussia Dortmund"`)
- `eventDate`: Etkinlik tarihi (`YYYY-MM-DD`, Örn: `"2026-11-24"`)
- `eventLocation` (`city`): Etkinliğin gerçekleşeceği şehir (Örn: `"Düsseldorf"`)
- `eventCountry`: Ülke kodu / bayrağı (Örn: `"DE"`)
- `stubhubEventUrl`: Temiz StubHub SEO URL'i (Örn: `ttps://www.stubhub.ie/fc-bayern-munich-vs-rb-leipzig-tickets-allianz-arena-17-10-2026/event/...`)
- `stubhubEventId`: StubHub benzersiz etkinlik ID'si (Örn: `107198249`)

eventFullName == eventName olarak türetilir.

---

#### Önizleme, Düzenleme ve Onay Aşaması
Etkinlik seçildikten sonra arayüzde bir onay kartı açılır:
- `eventFullName` ve `eventDate` alanları düzenlenebilir inputlar olarak gösterilir.
- Kullanıcı dilerse ismi özelleştirebilir (örneğin `"Bayern Munich vs Borussia Dortmund - München"` yapabilir).
- **"Onayla ve Devam Et"** tıklandığında Adım 3'e (`category`, `sections`, `minSeats`) ilerlenir.
- **"Temizle / Değiştir"** tıklandığında seçim sıfırlanarak tekrar arama listesine dönülür.

#### Örnek Senaryo Akışı:
1. "Futbol" seçimi yapılır.
2. Arama kutusuna "Bayern" yazılır.
   ├─ Tarih girilmediyse: Bugünden sonraki tüm Bayern maçları kronolojik listelenir.
   └─ Tarih girildiyse (örn: 2026-11-01 / 2026-11-30): Yalnızca Kasım 2026 maçları listelenir.
3. Listeden "24.11.2026 München, Germany — Bayern Munich vs Borussia Dortmund" kartına tıklanır.
   ├─ eventName: "Bayern Munich vs Borussia Dortmund"
   ├─ eventLocation: "München"
   └─ eventFullName: "Bayern Munich vs Borussia Dortmund" (eventFullName == eventName kuralı).
4. Onay Ekranı açılır:
   ├─ Etkinlik Adı: [ Bayern Munich vs Borussia Dortmund ] (Düzenlenebilir input)
   ├─ Etkinlik Tarihi: [ 2026-11-24 ] (Düzenlenebilir date input)
   └─ [Onayla ve İlerle] Butonu -> Adım 3'e (2.3 İlgili etkinliğin diğer sitelerdeki karşılığının listesi ve Onayı) yönlendirir.

## 2.3 İlgili etkinliğin diğer sitelerdeki karşılığının listesi ve Onayı
