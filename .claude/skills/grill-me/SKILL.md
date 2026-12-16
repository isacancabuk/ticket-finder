---
name: grill-me
description: Koda geçmeden önce istek netleşene kadar Türkçe, önerili sorular sorar. Kullanıcı yeni bir özellik, ekran ya da akış istediğinde, mevcut bir davranışı değiştirmek istediğinde veya "konuşalım", "kurgulayalım", "şöyle bir şey yapmak istiyorum" dediğinde ve sonucu değiştirecek açık kararlar varsa kendiliğinden kullan. Hata düzeltme, küçük ve net değişiklik, bilgi sorusu ya da kullanıcının "direkt yap" dediği işlerde kullanma.
argument-hint: "[yapmak istediğin şey, dağınık da olabilir]"
---

<!-- Kaynak: github.com/mattpocock/skills (grill-me + grilling, MIT, © 2026 Matt Pocock), Türkçeye ve projeye uyarlandı.
     Kaldırmak için .claude/skills/grill-me klasörünü silmek yeterli. -->

Konu: $ARGUMENTS

Konu boşsa konuşmada en son geçen işi al; o da yoksa ne yapmak istediğini sor.

Soru sayısını işe göre ayarla: tek açık karar varsa tek soru yeter, açık karar yoksa soru sormadan işe başla.

Kullanıcıyla ortak bir anlayışa varana kadar soru sor. Bu sırada kod yazma, dosya değiştirme.

## Önce
1. İlgili dokümanı ve kodu oku. Oradan öğrenilebilecek bir şeyi kullanıcıya sorma.
2. İsteği kendi cümlelerinle 2-4 cümlede özetle ("Anladığım şu: …"). Yanlışsa kullanıcı düzeltsin.

## Sorular
Kararları bir ağaç gibi düşün: bazı sorular ancak başka bir karar verilince anlam kazanır. Turlar halinde ilerle:
- Bir turda sadece cevabı başka açık soruya bağlı olmayanları sor, en önemliden başlayarak.
- Her sorunun altına önerini yaz. Soruyu, "evet" cevabı öneriyi kabul edecek şekilde kur.
- Sade Türkçe kullan. Ekranda ne göreceğini ya da günlük işte ne değişeceğini somut örnekle anlat; gerekmedikçe dosya ya da fonksiyon adı verme.
- Yerleşim sorularında küçük bir metin taslağı göster.
- Sonucu değiştirmeyecek ayrıntıları sorma; kendin karar ver ve özette belirt.

Biçim:

**1. <kısa başlık>:** <soru, varsa seçenekler>
→ Önerim: <öneri ve kısa nedeni>

Turun sonunda kullanıcıya hatırlat: hepsine katılıyorsa "evet" yeterli, farklı düşündüklerini numarasıyla yazabilir. Sonra cevabı bekle.

## Bitiş
Açık karar kalmayınca şunları yaz ve onay iste:
- Ne yapılacak
- Ne yapılmayacak / sonraya kalan
- Senin verdiğin küçük kararlar
- Bittiğini nasıl kontrol edeceğin

Kullanıcı onaylamadan koda geçme. Onaydan sonra kararları ilgili dokümana tarihle yaz ve işe başla.
