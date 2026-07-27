import { useEffect, useState, useCallback } from "react";
import { useLoaderData, useRevalidator } from "react-router-dom";
import { apiFetch } from "../api";
import PrimaryHeader from "./PrimaryHeader";
import PrimaryMain from "./PrimaryMain";
import PrimaryQueryModal from "./PrimaryQueryModal";
import ThemeToggle from "../Shared/ThemeToggle";
import AdminToggle from "../Shared/AdminToggle";
import PageNavToggle from "../Shared/PageNavToggle";

export function PrimaryLayout() {
  const queries = useLoaderData();
  const revalidator = useRevalidator();

  const [selectedQuery, setSelectedQuery] = useState(null);

  // Auto-refresh every 10 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      if (revalidator.state === "idle") {
        revalidator.revalidate();
      }
    }, 10_000);

    return () => clearInterval(interval);
  }, [revalidator]);

  // Auto-expire: stop queries whose event date has passed
  // Runs on first mount and every 5 minutes
  useEffect(() => {
    let cancelled = false;

    async function runAutoExpire() {
      try {
        const res = await apiFetch("/queries/auto-expire", { method: "POST" });
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (data.expired > 0 && revalidator.state === "idle") {
            revalidator.revalidate();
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
  }, [revalidator]);

  // Keep selectedQuery in sync with fresh data after revalidation or change in queries
  useEffect(() => {
    if (selectedQuery) {
      const updated = queries.find((q) => q.id === selectedQuery.id);
      if (updated) {
        setSelectedQuery(updated);
      } else {
        // Query was deleted
        setSelectedQuery(null);
      }
    }
  }, [queries, selectedQuery?.id]);

  const handleCardClick = useCallback((query) => {
    setSelectedQuery(query);
  }, []);

  const handleCloseModal = useCallback(() => {
    setSelectedQuery(null);
  }, []);

  return (
    <main className="min-h-screen w-full flex flex-col items-center bg-[var(--bg-app)] text-[var(--text-app)]">
      <ThemeToggle />
      <AdminToggle />
      <PageNavToggle />
      <PrimaryHeader />
      <PrimaryMain queries={queries} onCardClick={handleCardClick} />
      {selectedQuery && (
        <PrimaryQueryModal query={selectedQuery} onClose={handleCloseModal} />
      )}
    </main>
  );
}
