import { formatDate, formatDateTime } from "./prepUtils";
import ui from "./EventPrepPage.module.css";

const STATUS_LABEL = { DRAFT: "Taslak", SENT: "Gönderildi", ARCHIVED: "Arşiv" };

/** Şablon listesi; satıra tıklayınca şablon açılır */
export default function TemplateList({ templates, onOpen }) {
  return (
    <div className={`${ui.card} ${ui.listCard}`}>
      <div className={ui.listHead} aria-hidden="true">
        <span>Şablon</span>
        <span>Mekan</span>
        <span>Tarihler</span>
        <span>Broker</span>
        <span className={ui.right}>Güncellendi</span>
      </div>
      {templates.map((t) => {
        const [first, ...rest] = t.events;
        return (
          <button key={t.id} type="button" className={ui.listRow} onClick={() => onOpen(t.id)}>
            <span className={ui.listMain}>
              <span className={ui.listName}>{t.name}</span>
              <span className={ui.listSub}>
                {t.artist || "—"}
                {t.hasChanges && (
                  <span className={`${ui.chip} ${ui.chipWarn}`} title="TixStock'ta etkinlik ya da harita değişti">TixStock'ta değişiklik</span>
                )}
                {t.status !== "DRAFT" && (
                  <span className={`${ui.chip} ${t.status === "SENT" ? ui.chipAccent : ""}`}>{STATUS_LABEL[t.status] || t.status}</span>
                )}
              </span>
            </span>
            <span className={ui.listCell}>
              <span>{t.venueName?.split(",")[0] || "—"}</span>
              <span className={ui.listSub}>{t.city || ""}</span>
            </span>
            <span className={ui.listCell}>
              <span>{first ? formatDate(first.eventDate, { weekday: false }) : "—"}</span>
              {rest.length > 0 && <span className={ui.listSub}>+{rest.length} tarih</span>}
            </span>
            <span className={ui.listCell}>{t.broker}</span>
            <span className={`${ui.listCell} ${ui.right} ${ui.muted}`}>{formatDateTime(t.updatedAt)}</span>
          </button>
        );
      })}
    </div>
  );
}
