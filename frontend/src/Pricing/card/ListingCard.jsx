import { useEffect, useRef, useState } from "react";
import "/node_modules/flag-icons/css/flag-icons.min.css";
import { PLATFORM_META } from "../utils/platformMatching";
import { STATUS, SITE_COLUMNS, FLAG_CODE_MAP, CONDITION_GLYPH, formatDate, displayStatus } from "./listingMeta";
import styles from "./ListingCard.module.css";

/* ======================================================================
 * İlan Fiyatlandırma kartı (tasarım: "İlan Fiyatlandırma kart tasarımı")
 *
 * Satırlar ilanın kategorileri, sütunlar İlan Fiyatı + Referans Aralığı + Primary + secondary siteler.
 * Veri backend'den hazır gelir (docs/listing-pricing/backend-scheduler.md §12):
 *   listing.status, listing.badges, listing.decision = { rowId, quantity, site }, listing.sourceSite,
 *   listing.telegramNotify, listing.telegramMutedConditions
 *   category.conditionsDual / conditionsQuad, category.opportunitySitesDual / opportunitySitesQuad
 *   category.sites[site] = { state: "none" | "searching" | "error" | "price", dual, quad }   (EUR cent)
 * ====================================================================== */

/** Kartta bildirimi ayrı ayrı açılıp kapatılabilen koşullar (§13 Karar 2) */
const ALERT_CONDITIONS = ["PRICE_UP", "LOW_STOCK", "OPPORTUNITY", "STOCKABLE", "PRICE_DOWN"];


/** EUR cent → tam euro (tasarımdaki gibi ayraçsız: 2350) */
const formatPrice = (cents) => (cents == null ? null : String(Math.round(cents / 100)));

/** Hücre metinleri (§12 Karar 2): "—", "Aranıyor", "Hata" ya da fiyat; fiyat yoksa o satırda "Aranıyor" */
function cellLines(cell) {
  if (!cell || cell.state === "none") return { kind: "none", dual: "—", quad: "—" };
  if (cell.state === "error") return { kind: "error", dual: "Hata", quad: "Hata" };
  if (cell.state === "searching") return { kind: "searching", dual: "Aranıyor", quad: "Aranıyor" };
  return { kind: "price", dual: formatPrice(cell.dual) ?? "Aranıyor", quad: formatPrice(cell.quad) ?? "Aranıyor", dualMissing: cell.dual == null, quadMissing: cell.quad == null };
}

/**
 * Bir hücrenin işaretleri (§9 Karar 5): fiyat koşulları ilan fiyatında ve source sitede,
 * AZ BİLET VAR source sitede, FIRSAT VAR tetikleyen target sitelerde, STOK YAPILABİLİR Primary'de.
 * @param {"own"|string} column - "own" ya da site adı
 */
function marksFor(category, column, sourceSite, quantity) {
  const k = quantity === 2 ? "Dual" : "Quad";
  return (category[`conditions${k}`] || []).filter((c) => {
    if (c === "PRICE_UP" || c === "PRICE_DOWN") return column === "own" || column === sourceSite;
    if (c === "LOW_STOCK") return column === sourceSite;
    if (c === "STOCKABLE") return column === "ticketmaster";
    return c === "OPPORTUNITY" && (category[`opportunitySites${k}`] || []).includes(column);
  });
}

export default function ListingCard({ listing, canModify = false, onOpen, onEditPrices, onCheckNow, onToggleNotify, onToggleCondition, busy = false }) {
  const status = displayStatus(listing);
  const { label, tone } = STATUS[status];
  const labelTail = label.split(" ").pop(); // İkon son kelimeyle aynı satırda, hemen sağında
  const labelHead = label.slice(0, label.length - labelTail.length).trim();
  const decision = status === listing.status ? listing.decision : null;
  // Durdurulmuş / tarihi geçmiş ilanda eski koşullar rozet olarak gösterilmez (modal ile aynı)
  const badges = status === "STOPPED" || status === "EXPIRED" ? [] : (listing.badges || []).filter((b) => STATUS[b] && b !== status);
  const inactive = status === "STOPPED" || status === "EXPIRED";
  const marks = (category, column) =>
    inactive ? {} : { 2: marksFor(category, column, listing.sourceSite, 2), 4: marksFor(category, column, listing.sourceSite, 4) };

  const rawCC = (listing.eventCountry || "").toLowerCase();
  const flagCode = FLAG_CODE_MAP[rawCC] || rawCC;

  // Kaynak sitenin sütunu hafif mor zeminle ayrılır (source-site.md §5); diğerlerinde iki sitede bir şerit
  const colClass = (site, i) =>
    [styles.siteCol, site.key === listing.sourceSite ? styles.sourceCol : i % 2 ? styles.stripeCol : ""].join(" ");

  return (
    <article
      className={`${styles.card} ${onOpen ? styles.clickable : ""}`}
      data-tone={tone}
      // Kart tıklanınca query modal'ı açılır; butonlar ve linkler kendi işini yapar
      onClick={(e) => onOpen && !e.target.closest("button, a, input, label") && onOpen(listing.listingId)}
    >
      {/* ── Not ── */}
      <div className={styles.noteRow}>
        <p className={styles.note}>
          <b>NOT:</b> {listing.description || "—"}
        </p>
        {status === "EXPIRED" && (
          <span className={styles.expiredBadge}>
            <ClockIcon size={14} />
            TARİH GEÇTİ
          </span>
        )}
      </div>

      {/* ── Durum · etkinlik · ülke · broker ── */}
      <div className={styles.head}>
        <div className={styles.statusBlock}>
          <div className={styles.status}>
            <span className={styles.statusLabel}>
              {labelHead}{" "}
              <span className={styles.statusTail}>
                {labelTail} <StatusIcon tone={tone} />
              </span>
            </span>
          </div>
          {badges.length > 0 && (
            <div className={styles.badges}>
              {badges.map((b) => (
                <span key={b} className={styles.badge} data-tone={STATUS[b].tone}>
                  <span className={styles.badgeGlyph} aria-hidden="true">
                    {CONDITION_GLYPH[b]}
                  </span>
                  {STATUS[b].label}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className={styles.event}>
          <span className={styles.eventDate}>{formatDate(listing.eventDate)}</span>
          <h3 className={styles.eventName}>{listing.eventFullName}</h3>
        </div>

        <div className={styles.country}>
          {flagCode && <span className={`fi fi-${flagCode} ${styles.flag}`} aria-hidden="true" />}
          <span>{listing.eventCountry || "—"}</span>
        </div>

        <div className={styles.broker}>
          <span className={styles.brokerLabel}>Broker</span>
          <span className={styles.brokerName}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 8 0 0 1 16 0" />
            </svg>
            {listing.brooker}
          </span>
        </div>
      </div>

      {/* ── Aksiyonlar (yalnızca ilanın broker'ı ve admin, §12 Karar 7) ── */}
      {canModify && (
        <div className={styles.actions}>
          <NotifyMenu listing={listing} busy={busy} onToggleNotify={onToggleNotify} onToggleCondition={onToggleCondition} />
          <button
            type="button"
            className={styles.checkBtn}
            onClick={() => onCheckNow(listing.listingId)}
            disabled={busy || inactive}
            title={inactive ? "Durdurulmuş ya da tarihi geçmiş ilan kontrol edilmez" : "Tüm siteler en kısa sürede kontrol edilir"}
          >
            <RefreshIcon />
            Şimdi kontrol et
          </button>
          <button type="button" className={styles.editBtn} onClick={() => onEditPrices(listing.listingId)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            İlan Fiyatı / Referans Aralığı Düzenle
          </button>
        </div>
      )}

      {/* ── Fiyat tablosu ── */}
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.catHead} aria-label="Kategori" />
              <th className={styles.ownCol}>
                <span className={styles.siteHead}>
                  <span className={styles.ownBadge} aria-hidden="true">İ</span>
                  İlan Fiyatı
                </span>
              </th>
              <th className={styles.refCol}>
                <span className={styles.siteHead} title="Kaynak ortalamasının yüzde kaç fazlası normal sayılır (75–125 = × 1,75 – × 2,25)">
                  <span className={`${styles.ownBadge} ${styles.refBadge}`} aria-hidden="true">%</span>
                  Referans Aralığı
                </span>
              </th>
              {SITE_COLUMNS.map((site, i) => (
                <th
                  key={site.key}
                  className={colClass(site, i)}
                  title={site.key === listing.sourceSite ? `Kaynak site: ortalama ve AZ BİLET VAR ${site.label} ilanlarından hesaplanır` : undefined}
                >
                  <SiteHead site={site} url={listing[site.urlField]} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {listing.categories.map((category) => {
              const focus = decision?.rowId === category.id;
              const focusQty = focus ? decision.quantity : null;
              const flagged = !inactive && (category.conditionsDual?.length > 0 || category.conditionsQuad?.length > 0);
              return (
                <tr key={category.id} className={focus ? styles.focusRow : undefined}>
                  <th scope="row" className={`${styles.catName} ${flagged ? styles.catFlagged : ""}`}>
                    {category.category}
                  </th>
                  <td className={styles.ownCol}>
                    <PricePair
                      dual={formatPrice(category.listingPriceDual)}
                      quad={formatPrice(category.listingPriceQuad)}
                      strong
                      focusQty={focusQty}
                      marks={marks(category, "own")}
                    />
                  </td>
                  <td className={styles.refCol}>
                    <RangePair category={category} />
                  </td>
                  {SITE_COLUMNS.map((site, i) => {
                    const cell = cellLines(category.sites?.[site.key]);
                    const decides = focus && decision.site === site.key;
                    return (
                      <td key={site.key} className={colClass(site, i)}>
                        <PricePair dual={cell.dual} quad={cell.quad} kind={cell.kind} cell={cell} focusQty={decides ? focusQty : null} marks={marks(category, site.key)} />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}

/** Referans aralığı sütunu (source-site.md §6): varsayılandan (75–125) farklıysa vurgulu */
function RangePair({ category }) {
  return (
    <div className={styles.pair}>
      {[
        ["Dual", "2'li"],
        ["Quad", "4'lü"],
      ].map(([k, qty]) => {
        const low = category[`referenceLow${k}`] ?? 75;
        const high = category[`referenceHigh${k}`] ?? 125;
        const custom = low !== 75 || high !== 125;
        return (
          <div key={k} className={styles.line}>
            <span className={styles.qty}>{qty}</span>
            <span
              className={`${styles.value} ${styles.rangeValue} ${custom ? styles.rangeCustom : ""}`}
              title={`Kaynak ortalaması × ${((100 + low) / 100).toLocaleString("tr-TR")} – × ${((100 + high) / 100).toLocaleString("tr-TR")}`}
            >
              %{low}–{high}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Sütun başlığı: ilanda sitenin linki varsa etkinlik sayfasını yeni sekmede açar */
function SiteHead({ site, url }) {
  const content = (
    <>
      <img src={PLATFORM_META[site.key].logo} alt="" className={styles.siteLogo} />
      {site.label}
    </>
  );
  if (!/^https?:\/\//i.test(url || "")) return <span className={styles.siteHead}>{content}</span>;
  return (
    <a className={`${styles.siteHead} ${styles.siteLink}`} href={url} target="_blank" rel="noopener noreferrer" title={`${site.label} sayfasını aç`}>
      {content}
    </a>
  );
}

/**
 * Zil ve koşul bazlı bildirim seçimi (§13 Karar 2): zilin üzerine gelince (dokunmatikte dokununca) açılır.
 * "Tüm bildirimler" ana anahtardır; kapalıyken koşullar seçilemez.
 */
function NotifyMenu({ listing, busy, onToggleNotify, onToggleCondition }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const master = Boolean(listing.telegramNotify);
  const muted = listing.telegramMutedConditions || [];

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (e.key === "Escape" || (e.type === "pointerdown" && !rootRef.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={styles.notifyWrap} data-open={open}>
      <button
        type="button"
        className={`${styles.notifyBtn} ${master ? (muted.length ? styles.notifyPartial : styles.notifyOn) : ""}`}
        aria-label="Bildirim ayarları"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {master ? <BellIcon /> : <BellOffIcon />}
      </button>
      <div className={styles.notifyMenu} role="group" aria-label="Telegram bildirimleri">
        <div className={styles.notifyPanel}>
          <button
            type="button"
            className={`${styles.notifyOption} ${styles.notifyMaster}`}
            data-on={master}
            aria-pressed={master}
            onClick={() => onToggleNotify(listing.listingId, !master)}
            disabled={busy}
          >
            <span aria-hidden="true">{master ? "🔔" : "🔕"}</span>
            Tüm bildirimler
          </button>
          {ALERT_CONDITIONS.map((c) => {
            const on = !muted.includes(c);
            return (
              <button
                key={c}
                type="button"
                className={styles.notifyOption}
                data-tone={STATUS[c].tone}
                data-on={on}
                aria-pressed={on}
                onClick={() => onToggleCondition(listing.listingId, c, on ? [...muted, c] : muted.filter((m) => m !== c))}
                disabled={busy || !master}
              >
                <span aria-hidden="true">{on ? "🔔" : "🔕"}</span>
                {STATUS[c].label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Bir hücrede alt alta 2'li ve 4'lü değerleri; marks her adetin koşulları, focusQty kartın status'ünü belirleyen adet */
function PricePair({ dual, quad, strong = false, kind = "price", cell = null, focusQty = null, marks = {} }) {
  const lineClass = (q) => {
    const missing = q === 2 ? cell?.dualMissing : cell?.quadMissing;
    return [
      styles.value,
      strong ? styles.valueStrong : "",
      kind === "none" ? styles.valueMuted : "",
      kind === "searching" || missing ? styles.valueSearching : "",
      kind === "error" ? styles.valueError : "",
      marks[q]?.length ? styles.valueMarked : "",
      focusQty === q ? styles.valueFocus : "",
    ].join(" ");
  };
  return (
    <div className={styles.pair}>
      {[
        [2, "2'li", dual],
        [4, "4'lü", quad],
      ].map(([q, qty, value]) => (
        <div key={q} className={styles.line}>
          <span className={styles.qty}>{qty}</span>
          <span
            className={lineClass(q)}
            data-tone={marks[q]?.length ? STATUS[marks[q][0]].tone : undefined}
            title={marks[q]?.length ? marks[q].map((c) => STATUS[c].label).join(" · ") : undefined}
          >
            {marks[q]?.map((c) => (
              <span key={c} className={styles.glyph} data-tone={STATUS[c].tone}>
                {CONDITION_GLYPH[c]}
              </span>
            ))}
            {value}
          </span>
        </div>
      ))}
    </div>
  );
}

const iconProps = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };

function ClockIcon({ size = 30 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...iconProps} strokeWidth="2.6">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" {...iconProps} strokeWidth="2">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function BellOffIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" {...iconProps} strokeWidth="2">
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
      <path d="M18 8a6 6 0 0 0-9.33-5" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" {...iconProps} strokeWidth="2.2">
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

function StatusIcon({ tone }) {
  const common = { width: 30, height: 30, viewBox: "0 0 24 24", ...iconProps };
  switch (tone) {
    case "priceUp":
      return (
        <svg {...common} strokeWidth="3">
          <path d="M12 19V5" />
          <path d="M5 12l7-7 7 7" />
        </svg>
      );
    case "priceDown":
      return (
        <svg {...common} strokeWidth="3">
          <path d="M12 5v14" />
          <path d="M19 12l-7 7-7-7" />
        </svg>
      );
    case "lowStock":
      return (
        <svg {...common} strokeWidth="2.6">
          <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </svg>
      );
    case "opportunity":
      return (
        <svg {...common} strokeWidth="2.6">
          <path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7Z" />
        </svg>
      );
    case "stockable":
      return (
        <svg {...common} strokeWidth="2.4">
          <path d="m3.3 7.5 8.7 5 8.7-5" />
          <path d="M12 22.5v-10" />
          <path d="M21 16.5v-9a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4a2 2 0 0 0-1 1.7v9a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7Z" />
        </svg>
      );
    case "stopped":
      return (
        <svg {...common} strokeWidth="2.6">
          <circle cx="12" cy="12" r="9" />
          <path d="M10 9v6" />
          <path d="M14 9v6" />
        </svg>
      );
    case "expired":
      return <ClockIcon />;
    default:
      return (
        <svg {...common} strokeWidth="3">
          <path d="M5 9h14" />
          <path d="M5 15h14" />
        </svg>
      );
  }
}
