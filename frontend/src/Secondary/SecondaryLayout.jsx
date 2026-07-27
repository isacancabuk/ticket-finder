import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../api";
import SecondaryHeader from "./SecondaryHeader";
import SecondaryMain from "./SecondaryMain";
import ThemeToggle from "../Shared/ThemeToggle";
import AdminToggle from "../Shared/AdminToggle";
import PageNavToggle from "../Shared/PageNavToggle";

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
    <main className="w-full flex flex-col items-center bg-[var(--bg-app)] text-[var(--text-app)]">
      <ThemeToggle />
      <AdminToggle />
      <PageNavToggle />
      <SecondaryHeader onQueryCreated={handleQueryCreated} />
      <SecondaryMain queries={queries} onRefresh={fetchQueries} />
    </main>
  );
}
