# Mac Mini Geçiş Yol Haritası ve Kurulum Kılavuzu

Bu kılavuz, mevcut MacBook'unuzda çalışan tüm Ticketmaster/Ticket Finder backend ve frontend sistemini yeni Mac mini bilgisayarınıza eksiksiz ve sorunsuz bir şekilde taşımak için hazırlanmıştır.

---

## 📌 Mevcut Sistem Analizi (Neler Taşınacak?)

Yapılan taramalar sonucunda mevcut bilgisayarınızdaki sistem bileşenleri ve konfigürasyonlar şu şekildedir:

1. **Node.js Sürümü:** `v22.19.0` (LTS v22 serisi)
2. **Kullanılan Portlar:**
   - **`4000`**: Backend API Sunucusu (Express)
   - **`5173`**: Frontend Geliştirme Sunucusu (Vite)
   - **`5432`**: PostgreSQL Veritabanı (Docker Container)
   - **`3849`**: TicketOne Harvester Proxy (Chromium)
   - **`3850`**: TM IT Shop Harvester Proxy (Chromium)
   - **Cloudflared Tüneli:** API portunu (`4000`) dış dünyaya açmak için ad-hoc tünel kullanılır (`cloudflared tunnel --url http://localhost:4000`).
3. **Docker Veritabanı:**
   - Görsel: `postgres:16`
   - Konteyner Adı: `ticket-checker-postgres`
   - DB Adı: `ticket_checker` | Kullanıcı/Şifre: `postgres`/`postgres`
   - Veriler `postgres_data` Docker volume'unda saklanır.
4. **Git Tarafından Yoksayılan (Taşınması Gereken) Kritik Dosyalar:**
   - `backend/.env` (Tüm DB URL'leri, API anahtarları, admin tokenları buradadır. En kritik dosya!)
   - `backend/*-session-puppeteer/` ve `backend/*-cookies/` (Puppeteer tarayıcı oturumları, çerezler ve giriş yapılmış profiller. Taşınmazsa yeni cihazda tekrar login olmak gerekebilir.)

---

## 🛠️ Kurulum ve Geçiş Adımları (Adım Adım Yol Haritası)

### Aşama 1: Eski MacBook Üzerinde Hazırlık (Yedekleme)
Yeni bilgisayara geçmeden önce eski MacBook'unuzda aşağıdaki yedekleri alın.

#### 1. Veritabanı Yedeği Alma (Çok Önemli)
Eğer veritabanındaki mevcut sorguları, geçmiş taramaları ve verileri kaybetmek istemiyorsanız, Docker üzerindeki veritabanının yedeğini (SQL dump) alın.
Eski MacBook terminalinde projeyi durdurduktan veya DB çalışırken şu komutu çalıştırın:
```bash
docker exec -t ticket-checker-postgres pg_dump -U postgres -d ticket_checker > ~/Desktop/db_backup.sql
```
*(Bu komut masaüstünüze `db_backup.sql` adında bir dosya oluşturacaktır.)*

#### 2. Git Dışı Dosyaları Toplama
Git yedeğinde olmayan ve yeni bilgisayara kopyalamanız gereken dosyaları bir klasörde toplayın (örneğin Masaüstünde `macbook_yedek` adında bir klasör açın):
- `backend/.env` (Mutlaka kopyalayın!)
- Varsa aktif çerez dosyaları: `backend/fansale-cookies.json`, `backend/fifa-cookies.json`, `backend/fr-cookies.json` vb.
- Tarayıcı oturum klasörleri (Tekrar login olmamak için yararlı olabilir):
  - `backend/resale-session-puppeteer`
  - `backend/shop-session-puppeteer`
  - `backend/fansale-session-puppeteer`
  - `backend/ticketone-session-puppeteer`
  - `backend/shop-it-session-puppeteer`
  - `backend/hu-cookies`
  - `backend/ticketone-tokens`
  - `backend/shop-it-cookies`

---

### Aşama 2: Mac Mini Kurulumu (Monitör Bağlıyken - Arkadaşınızda)
Mac mini'yi ilk defa açtığınızda arkadaşınızın monitörünü, klavye ve faresini bağlayarak kurulum sihirbazını tamamlayın. Ardından aşağıdaki adımları sırayla uygulayın:

#### 1. macOS Kullanıcı ve Şifresiz Otomatik Giriş Ayarı (Çok Kritik!)
Monitörsüz (headless) kullanımda bilgisayar açıldığında şifre sormadan direkt masaüstüne ulaşması gerekir. Aksi takdirde TeamViewer arka planda çalışsa bile kilit ekranını geçemezsiniz.
- **FileVault Kapatılmalıdır:** 
  1. `Sistem Ayarları (System Settings) > Gizlilik ve Güvenlik (Privacy & Security) > FileVault` kısmına gidin.
  2. FileVault **AÇIK (ON)** ise mutlaka **KAPATIN (OFF)**. (FileVault disk şifrelemesidir ve açıkken otomatik giriş yapılması teknik olarak imkansızdır).
- **Otomatik Girişi Aktif Edin:**
  1. `Sistem Ayarları > Kullanıcılar ve Gruplar (Users & Groups)` sekmesine gidin.
  2. "Şununla otomatik giriş yap (Automatically log in as)" seçeneğinden kendi kullanıcınızı seçin ve şifrenizi girerek onaylayın.
- **Güç ve Uyku Ayarları (Kapanmaması İçin):**
  1. `Sistem Ayarları > Enerji Tasarrufu (Energy Saver)` veya `Ekran (Displays)` ayarlarına gidin.
  2. **Ekran kapandığında bilgisayarın uyku moduna geçmesini engelleyin** seçeneğini aktif edin.
  3. "Elektrik kesintisinden sonra otomatik olarak başlat (Start up automatically after a power failure)" seçeneğini aktif edin.

#### 2. TeamViewer Kurulumu ve İzinleri
- TeamViewer uygulamasını Mac mini'ye indirin ve kurun.
- **Başlangıç Ayarı:** TeamViewer ayarlarından "Sistem başlangıcıyla birlikte TeamViewer'ı başlat (Start TeamViewer with system)" seçeneğini aktif edin.
- **Kalıcı Şifre (Kolay Erişim):** Cihaza şifresiz veya sabit tek bir şifreyle bağlanabilmek için TeamViewer profilinizi eşleştirin ve "Kolay Erişim (Easy Access)" yetkisi verin veya güçlü bir kişisel şifre belirleyin.
- **macOS Sistem İzinleri (EN ÇOK UNUTULAN ADIM):**
  macOS güvenlik protokolleri nedeniyle TeamViewer'a elle izin vermezseniz bağlandığınızda ekranı göremez veya fareyi oynatamazsınız. Monitör bağlıyken mutlaka şunları yapın:
  1. `Sistem Ayarları > Gizlilik ve Güvenlik (Privacy & Security)` sekmesine gidin.
  2. **Ekran Kaydı (Screen Recording)** alanına TeamViewer'ı ekleyin ve aktif edin.
  3. **Erişilebilirlik (Accessibility)** alanına TeamViewer'ı ekleyin ve aktif edin.
  4. **Tam Disk Erişimi (Full Disk Access)** alanına TeamViewer'ı ekleyin ve aktif edin.
  *(TeamViewer'ı ilk açtığınızda bu izinleri vermeniz için sizi yönlendirecektir, hepsini onaylayın).*

#### 3. Terminal ve Geliştirici Araçları Kurulumu
Sırasıyla terminale aşağıdaki komutları yapıştırarak temel araçları kurun:

##### a. Xcode Command Line Tools (Git ve derleyiciler için şarttır):
```bash
xcode-select --install
```
*(Açılan pencerede yükle deyin ve bitmesini bekleyin).*

##### b. Homebrew Kurulumu:
```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```
*Not: Kurulum bittikten sonra ekranda yazan "Next steps" altındaki 2 adet komutu terminalde çalıştırarak brew yolunu profile ekleyin.*

##### c. iTerm2 ve Temel Uygulamaların Brew ile Kurulması:
```bash
# iTerm2, Ngrok ve Rectangle (Ekran pencerelerini düzenleme) kurulumu
brew install --cask iterm2 ngrok rectangle

# Mevcut MacBook'unuzda yüklü olan Brew formüllerinin kurulması
brew install ca-certificates cloudflared cocoapods gcc gmp isl libmpc libyaml lz4 mole mpfr neofetch openssl@3 ruby screenresolution xz zstd
```

##### d. Oh My Zsh ve Eklenti Kurulumları:
```bash
# Oh My Zsh kurulumu
sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)"

# zsh-autosuggestions eklentisi (Komut tamamlama)
git clone https://github.com/zsh-users/zsh-autosuggestions ${ZSH_CUSTOM:-~/.oh-my-zsh/custom}/plugins/zsh-autosuggestions

# zsh-syntax-highlighting eklentisi (Kod renklendirme)
git clone https://github.com/zsh-users/zsh-syntax-highlighting.git ${ZSH_CUSTOM:-~/.oh-my-zsh/custom}/plugins/zsh-syntax-highlighting
```
Eklentileri aktif etmek için `nano ~/.zshrc` yazıp `plugins=(git)` satırını bulun ve şu şekilde güncelleyin:
```text
plugins=(
  git
  zsh-autosuggestions
  zsh-syntax-highlighting
)
```
Kaydetmek için `Ctrl+O`, enter ve çıkmak için `Ctrl+X` tuşlarına basın. Terminali kapatıp açın.

##### e. Node.js (nvm ile sürüm yönetimi):
Node sürümünü kolayca yönetmek ve tam olarak `v22.19.0` sürümünü yüklemek için NVM kuruyoruz:
```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
```
*(Terminali kapatıp açın veya `source ~/.zshrc` yapın)*
Ardından Node.js kurun:
```bash
nvm install 22.19.0
nvm use 22.19.0
nvm alias default 22.19.0
```

##### f. Docker Desktop Kurulumu:
- [Docker Desktop for Mac (Apple Chip)](https://www.docker.com/products/docker-desktop/) sürümünü internetten indirin ve kurun. (Mac mini M serisi işlemci kullandığı için "Apple Chip" sürümü seçilmelidir).
- Docker uygulamasını açın, başlangıç ayarlarını tamamlayın ve arka planda çalıştığından emin olun.

---

### Aşama 3: Kod Tabanının Taşınması ve Çalıştırılması

#### 1. GitHub Bağlantısı ve Projenin Çekilmesi
- Mac mini üzerinde yeni bir SSH anahtarı oluşturun:
  ```bash
  ssh-keygen -t ed25519 -C "your_email@example.com"
  ```
- Çıkan public anahtarı kopyalayın:
  ```bash
  cat ~/.ssh/id_ed25519.pub
  ```
- Bu anahtarı GitHub profilinizdeki `Settings > SSH and GPG keys` alanına ekleyin.
- Projeyi istediğiniz bir klasöre çekin (Örn: `~/ticketmasteruk`):
  ```bash
  git clone git@github.com:isacancabuk/ticketmasteruk.git ~/ticketmasteruk
  ```

#### 2. Yedek Dosyaların (Git Dışı) Yerleştirilmesi
Eski MacBook'unuzdan aldığınız yedekleri AirDrop veya TeamViewer aracılığıyla Mac mini'ye aktarın.
- Masaüstündeki `db_backup.sql` dosyasını geçici olarak Mac mini masaüstüne koyun.
- `backend/.env` dosyasını yeni projede `~/ticketmasteruk/backend/.env` konumuna yerleştirin.
- Kopyaladığınız `resale-session-puppeteer`, `hu-cookies` vb. klasörleri `~/ticketmasteruk/backend/` dizininin içine atın.

#### 3. Bağımlılıkların Kurulması (npm install)
Terminale girip bağımlılıkları yükleyin:
```bash
# Backend bağımlılıkları
cd ~/ticketmasteruk/backend
npm install
npx playwright install --with-deps
npx puppeteer install

# Frontend bağımlılıkları
cd ~/ticketmasteruk/frontend
npm install
```

#### 4. Docker Database Başlatma ve Yedeği Geri Yükleme
- Proje ana dizininde terminali açın:
  ```bash
  cd ~/ticketmasteruk
  docker compose up -d
  ```
  *(Bu komut postgres:16 imajını indirecek ve konteyneri arka planda başlatacaktır).*

- **Veritabanını Sıfırdan Başlatmak İstiyorsanız (Eski veriler önemsizse):**
  Sadece şema tablolarını oluşturmak için backend dizininde şu komutu çalıştırın:
  ```bash
  cd ~/ticketmasteruk/backend
  npm run db:push
  ```

- **Eski MacBook Verilerini Aktarmak İstiyorsanız (Önerilen):**
  Masaüstünüze koyduğunuz `db_backup.sql` dosyasını Docker veritabanına import edin:
  ```bash
  docker exec -i ticket-checker-postgres psql -U postgres -d ticket_checker < ~/Desktop/db_backup.sql
  ```
  *Not: Eğer hata alırsanız veritabanının içi boş olmadığından olabilir. Önce temizlemek gerekebilir.*

---

### Aşama 4: Monitörsüz (Ofis) Kurulum Testi
Arkadaşınızın evinden ayrılmadan önce sistemi mutlaka monitörsüz çalışacak şekilde test edin:
1. Mac mini'nin HDMI kablosunu monitörden çekin.
2. Macbook'unuzdan TeamViewer ile Mac mini'ye bağlanmayı deneyin.
3. Ekran çözünürlüğünün düzgün olduğundan ve gecikme (lag) yapmadığından emin olun.
   *(Eğer ekran siyah kalıyorsa veya çözünürlük çok kötüyse, bir adet **HDMI Dummy Plug (Ekran Simülatörü)** edinmeniz gerekir).*
4. Mac mini'yi yeniden başlatın (Reboot) ve monitör bağlı değilken açıldığında şifre ekranını otomatik geçip masaüstüne ulaşıp ulaşmadığını, TeamViewer'ın otomatik bağlanıp bağlanmadığını test edin.

Her şey sorunsuz çalışıyorsa Mac mini'yi kapatıp kutusuna koyabilir ve ofiste sadece elektrik fişine ve internete (Ethernet kablosu veya Wi-Fi otomatik bağlanacak şekilde ayarlanmış olmalı) bağlayıp çalıştırabilirsiniz!

---

## ❓ Önemli Detaylar ve Soru-Cevaplar

**1. Docker'ı kurup giriş yaptığımda konteyneri direkt çalıştırabilir miyim?**
Evet. Proje dizininde `docker compose up -d` komutunu çalıştırmanız yeterlidir. Ancak Docker hacimleri (volume) bilgisayarın yerel diskinde saklandığı için, sadece konteyneri başlatmak verileri getirmez. Verileri taşımak için yukarıdaki **Aşama 1 > Adım 1 (Yedek Alma)** ve **Aşama 3 > Adım 4 (Yedek Yükleme)** adımlarını uygulamalısınız.

**2. .env ve gitignore edilen dosyalar sıkıntı yaratır mı?**
Evet, `.env` dosyası olmadan backend çalışamaz çünkü veritabanı şifreleri, API portu ve kritik servis tokenları bu dosyadadır. Bu dosyayı git ile taşıyamayacağınız için eski MacBook'tan **AirDrop** ile çekmek en hızlı ve güvenli yoldur. Puppeteer çerez dosyaları ve oturum klasörleri de aynı şekilde taşınmalıdır, aksi takdirde harvester'ların çerez yetkilendirmeleri sıfırlanır ve sistem ilk çalıştığında captcha veya login aşamasında takılabilir.

**3. Ofiste monitörsüz (headless) Mac mini çalıştırmak sorun yaratır mı?**
M-serisi Mac mini'ler monitör bağlı olmadığında GPU'yu (grafik birimini) tam modda çalıştırmayabilir. Bu da TeamViewer bağlantısında ekranın aşırı kasmasına, düşük çözünürlüğe veya siyah ekrana neden olabilir. 
- **Çözüm:** Ofise götürmeden önce Amazon veya bir teknoloji mağazasından **HDMI Dummy Plug (Sanal Ekran Soketi)** satın alıp Mac mini'nin arkasındaki HDMI portuna takın. Bu soket, Mac mini'ye 1080p veya 4K bir monitör bağlıymış gibi davranarak ekran kartının aktif olmasını ve akıcı bir TeamViewer deneyimi sunmasını sağlar.

**4. iTerm2 ve zsh ayarlarını tamamen nasıl taşırım?**
Yukarıdaki kılavuzda oh-my-zsh ve eklentilerini sıfırdan kurma adımlarını ekledik. Bu temiz bir kurulum sağlayacaktır. Eski bilgisayardaki özel temaları taşımak isterseniz `~/.zshrc` dosyasını da AirDrop ile aktarıp yeni bilgisayardakiyle değiştirebilirsiniz.
