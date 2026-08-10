/**
 * Shared Date Range Helper
 *
 * Provides date range calculations for general search filters.
 * Returns Unix millisecond timestamps matching Viagogo's format.
 *
 * Reusable across all general search implementations.
 */

/**
 * Get "This Week" date range (Monday 00:00 → Sunday 23:59:59.999).
 * Uses local time of the server.
 *
 * @returns {{ from: number, to: number }}
 */
export function getThisWeekRange() {
  const now = new Date();

  // Find Monday of current week
  const day = now.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;

  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);

  return {
    from: monday.getTime(),
    to: sunday.getTime(),
  };
}

/**
 * Get "This Month" date range (1st 00:00 → last day 23:59:59.999).
 *
 * @returns {{ from: number, to: number }}
 */
export function getThisMonthRange() {
  const now = new Date();

  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);

  const lastDay = new Date(
    now.getFullYear(),
    now.getMonth() + 1,
    0,
    23, 59, 59, 999
  );

  return {
    from: firstDay.getTime(),
    to: lastDay.getTime(),
  };
}

/**
 * Convert a Date or "YYYY-MM-DD" string to start-of-day Unix ms timestamp.
 *
 * @param {string|Date} date
 * @returns {number}
 */
export function toStartOfDayMs(date) {
  const d = typeof date === "string" ? new Date(date + "T00:00:00") : new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Convert a Date or "YYYY-MM-DD" string to end-of-day Unix ms timestamp.
 *
 * @param {string|Date} date
 * @returns {number}
 */
export function toEndOfDayMs(date) {
  const d = typeof date === "string" ? new Date(date + "T00:00:00") : new Date(date);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}
