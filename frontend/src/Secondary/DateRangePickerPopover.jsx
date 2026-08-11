import React, { useState, useEffect, useRef } from "react";
import styles from "./DateRangePickerPopover.module.css";

const MONTH_NAMES = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];
const DAY_NAMES = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

/**
 * DateRangePickerPopover
 *
 * Two-click date range picker: first click = From, second click = To.
 * Includes quick presets: "Tüm Tarihler", "Bu Hafta", "Bu Ay".
 *
 * Props:
 *   fromDate  - "YYYY-MM-DD" or "" (selected from date)
 *   toDate    - "YYYY-MM-DD" or "" (selected to date)
 *   onChange  - (from: string|null, to: string|null) => void
 *   onClose   - () => void
 */
export default function DateRangePickerPopover({
  fromDate,
  toDate,
  onChange,
  onClose,
}) {
  const today = new Date();
  const todayStr = today.toISOString().split("T")[0];

  // Parse initial view from fromDate or today
  const initDate = fromDate ? new Date(fromDate + "T00:00:00") : today;
  const [viewYear, setViewYear] = useState(initDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initDate.getMonth());

  // Selection state: "from" means next click sets From, "to" means next click sets To
  const [selectingWhat, setSelectingWhat] = useState(
    fromDate && !toDate ? "to" : "from"
  );

  const popoverRef = useRef(null);

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
        onClose?.();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose]);

  // Month navigation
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

  // Calendar grid
  const firstDay = new Date(viewYear, viewMonth, 1);
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  let startDay = firstDay.getDay() - 1;
  if (startDay < 0) startDay = 6;

  const handleDayClick = (day) => {
    const mm = String(viewMonth + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    const clicked = `${viewYear}-${mm}-${dd}`;

    if (selectingWhat === "from") {
      // Set From, clear To, switch to selecting To
      onChange(clicked, null);
      setSelectingWhat("to");
    } else {
      // Set To
      if (fromDate && clicked < fromDate) {
        // If clicked date is before From, swap: clicked becomes From, old From becomes To
        onChange(clicked, fromDate);
      } else {
        onChange(fromDate, clicked);
      }
      setSelectingWhat("from");
      // Auto-close after both dates selected
      onClose?.();
    }
  };

  // Check if a day is in the selected range
  const isDayInRange = (day) => {
    if (!fromDate || !toDate) return false;
    const mm = String(viewMonth + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    const dayStr = `${viewYear}-${mm}-${dd}`;
    return dayStr >= fromDate && dayStr <= toDate;
  };

  const isDayFrom = (day) => {
    if (!fromDate) return false;
    const mm = String(viewMonth + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return `${viewYear}-${mm}-${dd}` === fromDate;
  };

  const isDayTo = (day) => {
    if (!toDate) return false;
    const mm = String(viewMonth + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return `${viewYear}-${mm}-${dd}` === toDate;
  };

  // Quick presets
  const handleAllDates = () => {
    onChange(null, null);
    setSelectingWhat("from");
    onClose?.();
  };

  const handleThisWeek = () => {
    const now = new Date();
    const day = now.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const fmtDate = (d) => d.toISOString().split("T")[0];
    onChange(fmtDate(monday), fmtDate(sunday));
    setSelectingWhat("from");
  };

  const handleThisMonth = () => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const fmtDate = (d) => d.toISOString().split("T")[0];
    onChange(fmtDate(first), fmtDate(last));
    setSelectingWhat("from");
  };

  const handleClear = () => {
    onChange(null, null);
    setSelectingWhat("from");
  };

  // Format display labels
  const fmtShort = (dateStr) => {
    if (!dateStr) return "—";
    const d = new Date(dateStr + "T00:00:00");
    return `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}`;
  };

  return (
    <div className={styles.overlay} ref={popoverRef}>
      {/* Header */}
      <div className={styles.header}>
        <span className={styles.title}>Tarih Aralığı Seçin</span>
        <button type="button" className={styles.closeBtn} onClick={onClose}>
          ✕
        </button>
      </div>

      {/* From / To display */}
      <div className={styles.rangeDisplay}>
        <div
          className={`${styles.rangeItem} ${selectingWhat === "from" ? styles.rangeItemActive : ""}`}
          onClick={() => setSelectingWhat("from")}
        >
          <span className={styles.rangeLabel}>From</span>
          <span className={styles.rangeValue}>{fmtShort(fromDate)}</span>
        </div>
        <div
          className={`${styles.rangeItem} ${selectingWhat === "to" ? styles.rangeItemActive : ""}`}
          onClick={() => setSelectingWhat("to")}
        >
          <span className={styles.rangeLabel}>To</span>
          <span className={styles.rangeValue}>{fmtShort(toDate)}</span>
        </div>
      </div>

      {/* Quick presets */}
      <div className={styles.presets}>
        <button type="button" className={styles.presetBtn} onClick={handleAllDates}>Tüm Tarihler</button>
        <button type="button" className={styles.presetBtn} onClick={handleThisWeek}>Bu Hafta</button>
        <button type="button" className={styles.presetBtn} onClick={handleThisMonth}>Bu Ay</button>
      </div>

      {/* Month navigation */}
      <div className={styles.monthNav}>
        <button type="button" className={styles.navBtn} onClick={handlePrevMonth}>‹</button>
        <div className={styles.monthYearSelectors}>
          <select
            className={styles.monthSelect}
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
          >
            {MONTH_NAMES.map((name, idx) => (
              <option key={idx} value={idx}>{name}</option>
            ))}
          </select>
          <select
            className={styles.yearSelect}
            value={viewYear}
            onChange={(e) => setViewYear(Number(e.target.value))}
          >
            {Array.from({ length: 5 }, (_, i) => today.getFullYear() + i - 1).map(
              (y) => (
                <option key={y} value={y}>{y}</option>
              )
            )}
          </select>
        </div>
        <button type="button" className={styles.navBtn} onClick={handleNextMonth}>›</button>
      </div>

      {/* Day names */}
      <div className={styles.dayNames}>
        {DAY_NAMES.map((d) => (
          <span key={d} className={styles.dayNameCell}>{d}</span>
        ))}
      </div>

      {/* Calendar grid */}
      <div className={styles.calendarGrid}>
        {Array.from({ length: startDay }).map((_, i) => (
          <span key={`empty-${i}`} className={styles.emptyCell} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const mm = String(viewMonth + 1).padStart(2, "0");
          const dd = String(day).padStart(2, "0");
          const dayStr = `${viewYear}-${mm}-${dd}`;
          const isToday = dayStr === todayStr;
          const isFrom = isDayFrom(day);
          const isTo = isDayTo(day);
          const inRange = isDayInRange(day);

          let cellClass = styles.dayCell;
          if (inRange) cellClass += ` ${styles.dayCellInRange}`;
          if (isFrom) cellClass += ` ${styles.dayCellFrom}`;
          if (isTo) cellClass += ` ${styles.dayCellTo}`;
          if (isToday && !isFrom && !isTo) cellClass += ` ${styles.dayCellToday}`;

          return (
            <button
              key={day}
              type="button"
              className={cellClass}
              onClick={() => handleDayClick(day)}
            >
              {day}
            </button>
          );
        })}
      </div>

      {/* Clear button */}
      <button type="button" className={styles.clearBtn} onClick={handleClear}>
        Temizle
      </button>
    </div>
  );
}
