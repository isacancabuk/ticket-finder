import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../api";
import SecondaryHeader from "./SecondaryHeader";
import SecondaryMain from "./SecondaryMain";

export default function SecondaryLayout() {
  const [queries, setQueries] = useState([]);

  /* ── Fetch queries ─────────────────────────────────────────── */
  const fetchQueries = useCallback(async () => {
    try {
      const res = await apiFetch("/secondary/queries");
      if (res.ok) {
        const data = await res.json();
        setQueries(data);
      }
    } catch {
      // silently fail
    }
  }, []);

  // Initial load
  useEffect(() => {
    fetchQueries();
  }, [fetchQueries]);

  // Auto-refresh every 10 seconds
  useEffect(() => {
    const interval = setInterval(fetchQueries, 10_000);
    return () => clearInterval(interval);
  }, [fetchQueries]);

  // Auto-expire: stop secondary queries whose event date has passed
  // Runs on first mount and every 5 minutes
  useEffect(() => {
    let cancelled = false;

    async function runAutoExpire() {
      try {
        const res = await apiFetch("/secondary/auto-expire", { method: "POST" });
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (data.expired > 0) {
            fetchQueries();
          }
        }
      } catch {
        // Auto-expire is non-critical — silently fail
      }
    }

    // Run immediately on mount
    runAutoExpire();

    // Then every 5 minutes
    const interval = setInterval(runAutoExpire, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [fetchQueries]);

  /* ── Callback when a new query is created ────────────────── */
  const handleQueryCreated = useCallback(() => {
    fetchQueries();
  }, [fetchQueries]);

  return (
    <div className="w-full flex flex-col items-center pt-0 pb-0 px-3 md:py-6 md:px-8">
      <SecondaryHeader onQueryCreated={handleQueryCreated} />
      <SecondaryMain queries={queries} onRefresh={fetchQueries} />
    </div>
  );
}
