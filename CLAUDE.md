# Proje kuralları

Kullanıcıyla Türkçe konuş. Projenin tek geliştiricisi; ürün kararlarını o verir.

## Koda başlamadan
- İlgili dokümanı oku. Primary / Secondary için hangi dosyaların okunacağı: `.agents/AGENTS.md`.
- İlan Fiyatlandırma: `docs/listing-pricing/`. Etkinlik Hazırlık: `docs/event-prep/README.md`. My Listings: `docs/my-listings/README.md`.
- Alınan kararları ilgili dokümana tarihle yaz. `docs/` git'te takip edilmez, sadece bu bilgisayardadır.

## Git ve canlı sistem
- Commit ve push kullanıcıya ait: sorma, önerme, PR / commit araçları kullanma. Commit'e girmesi gereken yeni dosya varsa söyle.
- `.gitignore`'a sadece satır ekle; takipten çıkarma ancak açık onayla.
- Canlı sistem Mac mini'de (`~/ticket-finder`), frontend Vercel'de. Yerel veritabanında canlı veri yok; canlı veri gerekiyorsa kullanıcıya çalıştıracağı komutu ver.
- Migration: yerelde `prisma migrate dev` çalıştırma (`migrate diff` + `db execute` + `migrate resolve --applied`). Sunucuda `migrate deploy`.
- Yeni env değişkeni gerekiyorsa Mac mini için Terminal komutu ver; `.env` git'le gitmez.

## İzin gerektirenler
- TixStock / Connect'te gerçek ilan açma ya da mevcut ilanı değiştirme.
- Telegram'a yeni bildirim ekleme. Araç hataları loglanır, gruplara yazılmaz.
- Secondary davranışını istenmeden değiştirme.
- CAPTCHA, blok ya da cookie sorunu çıkarsa dur ve söyle; aşmaya çalışma.
- Token, cookie ve şifreleri ekrana, loga, dokümana ya da git'e yazma.

## Yazım
- Adetler "2'li" / "4'lü" yazılır, "x2" / "x4" değil (arayüz ve dokümanlar).
- Dokümanlarda teknik terimler İngilizce kalır (listing, section, scheduler…), anlatım Türkçe.

## Kontrol
- Backend: `cd backend && npm test`. Frontend: `cd frontend && npx eslint <değişen dosyalar>` ve `npx vite build`. `eslint src` eski hatalar yüzünden temiz çıkmaz; yeni hata ekleme.
- Ekranda görünen değişiklikleri tarayıcıda dene.
