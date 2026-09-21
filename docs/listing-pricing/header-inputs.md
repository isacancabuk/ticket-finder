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

### Adım Hiyerarşisi:
- **Adım 0 (2.0):** Yeni İlan / İlan Düzenle (İşlem Tipi Seçimi - `create` / `edit`)
- **Adım 1 (2.1):** Etkinlik Tipi Seçimi (`eventType`: Konser, Futbol)
- **Adım 2 (2.2):** Etkinlik Seçimi (`eventName`, `eventDate`, ...)
- **Adım 3 (2.3):** Kategori ve Section Seçimi (`category`, `sections`, `minSeats`)
- **Adım 4 (2.4):** İlan Fiyat Bilgileri (`listingPrices`)
- **Adım 5 (2.5):** Operasyonel Sorumlu / Broker Tanımı (`brooker`)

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