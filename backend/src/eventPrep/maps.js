/**
 * Harita saklama (PrepMap): TixStock SVG'si indirilir, temizlenir, sha256 ile tekil kaydedilir.
 * Harita sayfaya gömülüp tıklanabilir yapılacağı için (D13) içindeki çalıştırılabilir içerik
 * kayıttan önce temizlenir.
 */
import { createHash } from "crypto";
import prisma from "../prisma.js";

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * SVG'den script, foreignObject, olay öznitelikleri (on…), javascript: ve dış linkleri çıkarır.
 * Sadece iç referanslar (#id) ve data:image kalır.
 */
export function sanitizeSvg(svg) {
  let s = String(svg);
  s = s.replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, "");
  s = s.replace(/<!ENTITY[\s\S]*?>/gi, "");
  s = s.replace(/<script[\s\S]*?<\/script\s*>/gi, "").replace(/<script[^>]*\/>/gi, "");
  s = s.replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, "").replace(/<foreignObject[^>]*\/>/gi, "");
  s = s.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  s = s.replace(/\s+(xlink:href|href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, attr, _q, dq, sq) => {
    const v = (dq ?? sq ?? "").trim();
    return v.startsWith("#") || /^data:image\/(png|jpe?g|gif|webp);/i.test(v) ? m : "";
  });
  s = s.replace(/url\(\s*(?!['"]?\s*#)[^)]*\)/gi, "none");
  return s;
}

/**
 * SVG içeriğini PrepMap'e kaydeder (aynı içerik varsa mevcut kaydı döndürür).
 * @returns {Promise<{ id: string }>}
 */
export async function saveMapContent({ content, mime, source, sourceUrl = null }) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  if (buf.length > MAX_BYTES) throw Object.assign(new Error("Harita 5 MB'tan büyük"), { status: 400 });
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const existing = await prisma.prepMap.findUnique({ where: { sha256 }, select: { id: true } });
  if (existing) return existing;
  return prisma.prepMap.create({
    data: { sha256, mime, content: buf, sizeBytes: buf.length, source, sourceUrl },
    select: { id: true },
  });
}

/**
 * TixStock harita URL'sinden SVG indirip kaydeder. Hata olursa null döner (harita şablon için zorunlu değil).
 */
export async function saveTixstockMap(mapUrl) {
  if (!mapUrl) return null;
  try {
    const res = await fetch(mapUrl, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!/<svg[\s>]/i.test(text)) throw new Error("SVG değil");
    return await saveMapContent({ content: sanitizeSvg(text), mime: "image/svg+xml", source: "tixstock", sourceUrl: mapUrl });
  } catch (err) {
    console.warn(`[event-prep] Harita indirilemedi (${mapUrl}):`, err.message);
    return null;
  }
}

export function getMap(id) {
  return prisma.prepMap.findUnique({ where: { id }, select: { mime: true, content: true, sha256: true } });
}
