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

  /* ── Callback when a new query is created ────────────────── */
  const handleQueryCreated = useCallback(() => {
    fetchQueries();
  }, [fetchQueries]);

  return (
    <div className="w-full flex flex-col items-center py-6 px-4 md:px-8">
      <SecondaryHeader onQueryCreated={handleQueryCreated} />
      <SecondaryMain queries={queries} onRefresh={fetchQueries} />
    </div>
  );
}
