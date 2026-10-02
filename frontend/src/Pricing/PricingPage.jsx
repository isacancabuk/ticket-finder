import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../api";
import PricingHeader from "./PricingHeader";
import ListingWizardModal from "./ListingWizardModal";
import styles from "./PricingPage.module.css";

const formatEur = (cents) =>
  `${(cents / 100).toLocaleString("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;

export default function PricingPage() {
  // null = kapalı, "create" | "edit" = açık
  const [wizardMode, setWizardMode] = useState(null);
  const [listings, setListings] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [toast, setToast] = useState(null);

  const openCreate = useCallback(() => setWizardMode("create"), []);
  const openEdit = useCallback(() => setWizardMode("edit"), []);
  const closeWizard = useCallback(() => setWizardMode(null), []);

  const fetchListings = useCallback(async () => {
    try {
      const res = await apiFetch("/pricing-listings");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setListings(await res.json());
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
    }
  }, []);

  useEffect(() => {
    fetchListings();
  }, [fetchListings]);

  // Mobil alt çubuktaki "Yeni İlan" butonu
  useEffect(() => {
    window.addEventListener("open-create-panel", openCreate);
    return () => window.removeEventListener("open-create-panel", openCreate);
  }, [openCreate]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const handleSaved = useCallback(
    ({ mode }) => {
      setWizardMode(null);
      setToast(mode === "edit" ? "İlan başarıyla güncellendi" : "İlan başarıyla oluşturuldu");
      fetchListings();
    },
    [fetchListings]
  );

  return (
    <div className="w-full flex flex-col items-center pt-0 pb-0 px-3 md:py-6 md:px-8">
      <PricingHeader onCreate={openCreate} onEdit={openEdit} />

      {/* Geçici liste — asıl ilan kartları Modül 2 (card-design.md) ile gelecek */}
      {loadError ? (
        <div className={styles.emptyState}>
          <span className={styles.emptyTitle}>İlanlar yüklenemedi</span>
          <span className={styles.emptySubtitle}>{loadError}</span>
        </div>
      ) : listings.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={styles.emptyTitle}>Henüz ilan kartı yok</span>
          <span className={styles.emptySubtitle}>
            Yeni bir ilan oluşturmak için yukarıdaki <b>Yeni İlan</b> butonunu kullanın.
          </span>
        </div>
      ) : (
        <div className={styles.list}>
          {listings.map((l) => (
            <div key={l.listingId} className={styles.listItem}>
              <div className={styles.itemHead}>
                <span className={styles.itemTitle}>{l.eventFullName}</span>
                <span className={styles.itemBadge}>{l.eventType === "FOOTBALL" ? "Futbol" : "Konser"}</span>
                <span className={styles.itemBroker}>{l.brooker}</span>
              </div>
              <span className={styles.itemMeta}>
                {l.eventDate?.split("-").reverse().join(".")}
                {l.eventLocation ? ` · ${l.eventLocation}` : ""}
                {l.description ? ` · ${l.description}` : ""}
              </span>
              <div className={styles.itemCats}>
                {l.categories.map((c) => (
                  <span key={c.id} className={styles.itemCat}>
                    <b>{c.category}</b> 2&apos;li {formatEur(c.listingPriceDual)} · 4&apos;lü {formatEur(c.listingPriceQuad)}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {wizardMode && <ListingWizardModal mode={wizardMode} onClose={closeWizard} onSaved={handleSaved} />}

      {toast && (
        <div className={styles.toast} role="status">
          ✓ {toast}
        </div>
      )}
    </div>
  );
}
