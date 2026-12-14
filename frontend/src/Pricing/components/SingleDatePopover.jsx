import { useState, useEffect, useRef } from "react";
// Range picker ile birebir aynı görünüm için onun stilleri kullanılır
import styles from "../../Secondary/DateRangePickerPopover.module.css";

const MONTH_NAMES = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];
const DAY_NAMES = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

const pad = (n) => String(n).padStart(2, "0");

/**
 * SingleDatePopover — DateRangePickerPopover görünümünde tek tarih seçici.
 *
 * Props:
 *   value    - "YYYY-MM-DD" veya ""
 *   onChange - (dateStr: string) => void
 *   onClose  - () => void
 *   title    - başlık (varsayılan "Tarih Seçin")
 *   max      - "YYYY-MM-DD"; bundan sonraki günler seçilemez (opsiyonel)
 */
export default function SingleDatePopover({ value, onChange, onClose, title = "Tarih Seçin", max }) {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

  const initDate = value ? new Date(value + "T00:00:00") : today;
  const [viewYear, setViewYear] = useState(initDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initDate.getMonth());
  const popoverRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (popoverRef.current && !popoverRef.current.contains(e.target)) onClose?.();
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose]);

  const shiftMonth = (delta) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const firstDay = new Date(viewYear, viewMonth, 1);
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  let startDay = firstDay.getDay() - 1;
  if (startDay < 0) startDay = 6;

  const selectedLabel = value
    ? (() => {
        const d = new Date(value + "T00:00:00");
        return `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
      })()
    : "—";

  const yearOptions = Array.from({ length: 6 }, (_, i) => today.getFullYear() - 1 + i);
  if (!yearOptions.includes(viewYear)) yearOptions.push(viewYear);

  return (
    <div className={styles.overlay} ref={popoverRef}>
      <div className={styles.header}>
        <span className={styles.title}>{title}</span>
        <button type="button" className={styles.closeBtn} onClick={onClose}>
          ✕
        </button>
      </div>

      <div className={styles.rangeDisplay}>
        <div className={`${styles.rangeItem} ${styles.rangeItemActive}`}>
          <span className={styles.rangeLabel}>Seçili Tarih</span>
          <span className={styles.rangeValue}>{selectedLabel}</span>
        </div>
      </div>

      <div className={styles.monthNav}>
        <button type="button" className={styles.navBtn} onClick={() => shiftMonth(-1)}>‹</button>
        <div className={styles.monthYearSelectors}>
          <select className={styles.monthSelect} value={viewMonth} onChange={(e) => setViewMonth(Number(e.target.value))}>
            {MONTH_NAMES.map((name, idx) => (
              <option key={idx} value={idx}>{name}</option>
            ))}
          </select>
          <select className={styles.yearSelect} value={viewYear} onChange={(e) => setViewYear(Number(e.target.value))}>
            {yearOptions.sort((a, b) => a - b).map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </div>
        <button type="button" className={styles.navBtn} onClick={() => shiftMonth(1)}>›</button>
      </div>

      <div className={styles.dayNames}>
        {DAY_NAMES.map((d) => (
          <span key={d} className={styles.dayNameCell}>{d}</span>
        ))}
      </div>

      <div className={styles.calendarGrid}>
        {Array.from({ length: startDay }).map((_, i) => (
          <span key={`empty-${i}`} className={styles.emptyCell} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const dayStr = `${viewYear}-${pad(viewMonth + 1)}-${pad(day)}`;
          const isSelected = dayStr === value;
          const isToday = dayStr === todayStr;
          const isDisabled = Boolean(max) && dayStr > max;

          let cellClass = styles.dayCell;
          if (isSelected) cellClass += ` ${styles.dayCellFrom} ${styles.dayCellTo}`;
          else if (isToday) cellClass += ` ${styles.dayCellToday}`;

          return (
            <button
              key={day}
              type="button"
              className={cellClass}
              disabled={isDisabled}
              style={isDisabled ? { opacity: 0.3, cursor: "default", pointerEvents: "none" } : undefined}
              onClick={() => {
                onChange(dayStr);
                onClose?.();
              }}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
