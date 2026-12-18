import { formatDate, formatDateTime } from "./prepUtils";
import ui from "./EventPrepPage.module.css";
import s from "./TemplateEditor.module.css";

const sample = (names, n = 6) => (names.length > n ? `${names.slice(0, n).join(", ")} …` : names.join(", "));
const blocks = (list) => list.map((x) => `${x.category}: ${x.sections.length} blok (${sample(x.sections)})`).join(" · ");

/**
 * TixStock'ta etkinlik değiştiğinde şablonun üstündeki bant (docs/event-prep/README.md §11, 2026-12-18).
 * Değişiklik şablona kendiliğinden yazılmaz; "Değişiklikleri al" ile alınır.
 */
export default function TixstockChanges({ changes, sent, multiDate, busy, onApply }) {
  if (!changes?.hasChanges) return null;
  const gone = changes.events.some((e) => e.diff.gone);
  return (
    <div className={s.changes} role="status">
      <div className={s.changesHead}>
        <div>
          <div className={s.changesTitle}>TixStock'ta bu etkinlikte değişiklik var</div>
          <div className={s.changesSub}>
            Şablona kendiliğinden yazılmadı. Son kontrol: {formatDateTime(changes.checkedAt)}
          </div>
        </div>
        <button type="button" className={ui.btnPrimary} onClick={onApply} disabled={busy || gone} title={gone ? "Önce bulunamayan tarihi çıkarın" : undefined}>
          {busy ? "Alınıyor…" : "Değişiklikleri al"}
        </button>
      </div>
      <ul className={s.changesList}>
        {changes.events.map(({ id, eventDate, diff: d }) => {
          const pre = multiDate ? `${formatDate(eventDate, { weekday: false })}: ` : "";
          if (d.gone) return <li key={id} className={s.changesWarn}>{pre}Etkinlik TixStock'ta bulunamadı (silinmiş olabilir). Bu tarihi şablondan çıkarın.</li>;
          const rows = [];
          if (d.name) rows.push(`Etkinlik adı: ${d.name.from} → ${d.name.to}`);
          if (d.date) rows.push(`Tarih: ${formatDate(d.date.from, { weekday: false })} → ${formatDate(d.date.to, { weekday: false })}`);
          if (d.time) rows.push(`Saat: ${d.time.from?.slice(0, 5) || "—"} → ${d.time.to?.slice(0, 5) || "—"}`);
          if (d.addedCategories.length) rows.push(`Yeni kategori: ${d.addedCategories.map((c) => `${c.category} (${c.sections.length} blok)`).join(", ")}`);
          if (d.removedCategories.length) rows.push(`Kalkan kategori: ${d.removedCategories.map((c) => c.category).join(", ")}`);
          if (d.addedSections.length) rows.push(`Yeni blok: ${blocks(d.addedSections)}`);
          if (d.removedSections.length) rows.push(`Kalkan blok: ${blocks(d.removedSections)}`);
          if (d.addedExchanges.length) rows.push(`Yeni exchange: ${d.addedExchanges.map((x) => x.title).join(", ")}`);
          if (d.removedExchanges.length) rows.push(`Kalkan exchange: ${d.removedExchanges.map((x) => x.title).join(", ")}`);
          return rows.map((r) => <li key={`${id}:${r}`}>{pre}{r}</li>);
        })}
        {changes.removedGrouped.length > 0 && (
          <li className={s.changesWarn}>
            Gruptaki {changes.removedGrouped.length} blok TixStock'tan kalkıyor:{" "}
            {sample(changes.removedGrouped.map((x) => `${x.group || x.category} / ${x.section}`))}. Değişiklikleri aldıktan sonra
            kırmızı görünür; gruptan çıkarmadan gönderilemez.
          </li>
        )}
        {sent && <li>Şablon gönderilmiş: yeni kategori ya da bloklar için ilan açılması gerekebilir.</li>}
      </ul>
    </div>
  );
}
