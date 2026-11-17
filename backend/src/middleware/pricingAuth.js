import { createHmac, timingSafeEqual } from "crypto";

/* ======================================================================
 * İlan fiyatlandırma sayfasının yetkilendirmesi (backend-scheduler.md §12 Karar 7)
 *
 * - Admin: mevcut ADMIN_API_KEY token'ı (diğer sayfalarla aynı).
 * - Broker: PRICING_USERS="Cafer:şifre1,Kadir:şifre2,…" (kullanıcı adı = ilandaki brooker).
 *   Token = HMAC(ADMIN_API_KEY, "pricing-broker:<ad>"); saklama gerektirmez, ADMIN_API_KEY değişince hepsi geçersiz.
 * Bilinçli olarak basit: şifreler .env'de düz yazı, token süresiz.
 * Diğer sayfaların requireAuth'u değişmez; broker token'ı yalnızca ilan sayfasının endpoint'lerinde geçerlidir.
 * ====================================================================== */

/** PRICING_USERS → [{ name, password }] */
function pricingUsers() {
  return String(process.env.PRICING_USERS || "")
    .split(",")
    .map((pair) => {
      const i = pair.indexOf(":");
      return i === -1 ? null : { name: pair.slice(0, i).trim(), password: pair.slice(i + 1).trim() };
    })
    .filter((u) => u && u.name && u.password);
}

function brokerToken(name) {
  return createHmac("sha256", process.env.ADMIN_API_KEY || "").update(`pricing-broker:${name}`).digest("hex");
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Kullanıcı adı / şifre → broker oturumu (admin girişi auth.routes'ta, burada değil).
 * @returns {{ token: string, role: "broker", name: string } | null}
 */
export function loginBroker(username, password) {
  if (!process.env.ADMIN_API_KEY) return null;
  const user = pricingUsers().find((u) => u.name.toLowerCase() === String(username || "").trim().toLowerCase());
  if (!user || !safeEqual(user.password, password ?? "")) return null;
  return { token: brokerToken(user.name), role: "broker", name: user.name };
}

/** Token → { role, name } | null */
export function identifyPricingUser(token) {
  if (!token || !process.env.ADMIN_API_KEY) return null;
  if (safeEqual(token, process.env.ADMIN_API_KEY)) return { role: "admin", name: "admin" };
  const user = pricingUsers().find((u) => safeEqual(token, brokerToken(u.name)));
  return user ? { role: "broker", name: user.name } : null;
}

/** İlan sayfasının tüm endpoint'leri: girişsiz kişi veri göremez */
export function requirePricingUser(req, res, next) {
  const user = identifyPricingUser(req.headers["x-admin-token"]);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  req.pricingUser = user;
  next();
}

/** Durdur / devam ettir / sil yalnızca admin (query-modal.md §8) */
export function requirePricingAdmin(req, res, next) {
  if (req.pricingUser?.role !== "admin") return res.status(403).json({ error: "Bu işlemi yalnızca admin yapabilir" });
  next();
}

/** Admin her ilanı, broker yalnızca kendi ilanını değiştirebilir */
export function canModifyListing(user, listing) {
  return user?.role === "admin" || (user?.role === "broker" && listing?.brooker === user.name);
}
