import React, { useState, useEffect, useRef } from "react";
import styles from "./DatePickerPopover.module.css";

const MONTH_NAMES = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"
];

const DAY_NAMES = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

export default function DatePickerPopover({ value, onChange, onClose }) {
  // Parse initial selected date or default to current date
  const initialDate = value ? new Date(value + "T00:00:00") : new Date();

  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());
  const popoverRef = useRef(null);

  // Close when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
        onClose?.();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose]);

  // Navigate months
  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  // Generate calendar grid
  const firstDayOfMonth = new Date(viewYear, viewMonth, 1);
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  // ISO day: 0=Sun, 1=Mon, ..., 6=Sat -> Convert to 0=Mon, 6=Sun
  let startDay = firstDayOfMonth.getDay() - 1;
  if (startDay < 0) startDay = 6;

  const todayStr = new Date().toISOString().split("T")[0];

  const handleSelectDay = (day) => {
    const mm = String(viewMonth + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    const dateStr = `${viewYear}-${mm}-${dd}`;
    onChange(dateStr);
    onClose?.();
  };

  const handleQuickToday = () => {
    const today = new Date();
    const dateStr = today.toISOString().split("T")[0];
    onChange(dateStr);
    onClose?.();
  };

  const handleQuickTomorrow = () => {
    const tmr = new Date();
    tmr.setDate(tmr.getDate() + 1);
    const dateStr = tmr.toISOString().split("T")[0];
    onChange(dateStr);
    onClose?.();
  };

  const handleClear = () => {
    onChange("");
    onClose?.();
  };

  // Years option range (current year - 1 to current year + 4)
  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from({ length: 6 }, (_, i) => currentYear - 1 + i);

  return (
    <div className={styles.popoverContainer} ref={popoverRef} onClick={(e) => e.stopPropagation()}>
      {/* Header controls */}
      <div className={styles.header}>
        <button type="button" className={styles.navBtn} onClick={handlePrevMonth} title="Önceki Ay">
          ‹
        </button>
        <div className={styles.selectsRow}>
          <select
            value={viewMonth}
            onChange={(e) => setViewMonth(parseInt(e.target.value, 10))}
            className={styles.monthSelect}
          >
            {MONTH_NAMES.map((name, idx) => (
              <option key={name} value={idx}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={viewYear}
            onChange={(e) => setViewYear(parseInt(e.target.value, 10))}
            className={styles.yearSelect}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className={styles.navBtn} onClick={handleNextMonth} title="Sonraki Ay">
          ›
        </button>
      </div>

      {/* Weekday labels */}
      <div className={styles.weekdaysRow}>
        {DAY_NAMES.map((d) => (
          <span key={d} className={styles.weekdayLabel}>
            {d}
          </span>
        ))}
      </div>

      {/* Days grid */}
      <div className={styles.daysGrid}>
        {Array.from({ length: startDay }).map((_, i) => (
          <div key={`empty-${i}`} className={styles.emptyDay} />
        ))}
        {Array.from({ length: daysInMonth }).map((_, i) => {
          const dayNum = i + 1;
          const mm = String(viewMonth + 1).padStart(2, "0");
          const dd = String(dayNum).padStart(2, "0");
          const dateStr = `${viewYear}-${mm}-${dd}`;
          const isSelected = value === dateStr;
          const isToday = todayStr === dateStr;

          return (
            <button
              key={dayNum}
              type="button"
              className={`${styles.dayCell} ${isSelected ? styles.selected : ""} ${isToday ? styles.today : ""}`}
              onClick={() => handleSelectDay(dayNum)}
            >
              {dayNum}
            </button>
          );
        })}
      </div>

      {/* Footer shortcuts */}
      <div className={styles.footer}>
        <button type="button" className={styles.shortcutBtn} onClick={handleQuickToday}>
          Bugün
        </button>
        <button type="button" className={styles.shortcutBtn} onClick={handleQuickTomorrow}>
          Yarın
        </button>
        {value && (
          <button type="button" className={styles.clearBtn} onClick={handleClear}>
            Temizle
          </button>
        )}
      </div>
    </div>
  );
}
