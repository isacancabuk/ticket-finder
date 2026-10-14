import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../api";
import PricingHeader from "./PricingHeader";
import ListingWizardModal from "./ListingWizardModal";
import ListingCard from "./card/ListingCard";
import styles from "./PricingPage.module.css";

/** Karttaki "İlan Fiyatı Düzenle" sihirbazı bu adımda açar (5: Fiyatlar) */
const PRICE_STEP = 5;

export default function PricingPage() {
  // null = kapalı; { mode: "create" | "edit", listingId?, step? } = açık
  const [wizard, setWizard] = useState(null);
  const [listings, setListings] = useState(null); // null = yükleniyor
  const [loadError, setLoadError] = useState(null);
  const [toast, setToast] = useState(null);

  const openCreate = useCallback(() => setWizard({ mode: "create" }), []);
  const openEdit = useCallback(() => setWizard({ mode: "edit" }), []);
  const openEditPrices = useCallback((listingId) => setWizard({ mode: "edit", listingId, step: PRICE_STEP }), []);
  const closeWizard = useCallback(() => setWizard(null), []);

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
      setWizard(null);
      setToast(mode === "edit" ? "İlan başarıyla güncellendi" : "İlan başarıyla oluşturuldu");
      fetchListings();
    },
    [fetchListings]
  );

  return (
    <div className="w-full flex flex-col items-center pt-0 pb-0 px-3 md:py-6 md:px-8">
      <PricingHeader onCreate={openCreate} onEdit={openEdit} />

      {loadError ? (
        <div className={styles.emptyState}>
          <span className={styles.emptyTitle}>İlanlar yüklenemedi</span>
          <span className={styles.emptySubtitle}>{loadError}</span>
        </div>
      ) : listings === null ? (
        <div className={styles.emptyState}>
          <span className={styles.emptySubtitle}>İlanlar yükleniyor…</span>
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
            <ListingCard key={l.listingId} listing={l} onEditPrices={openEditPrices} />
          ))}
        </div>
      )}

      {wizard && (
        <ListingWizardModal
          key={`${wizard.mode}-${wizard.listingId || ""}`}
          mode={wizard.mode}
          editListingId={wizard.listingId}
          editStep={wizard.step}
          onClose={closeWizard}
          onSaved={handleSaved}
        />
      )}

      {toast && (
        <div className={styles.toast} role="status">
          ✓ {toast}
        </div>
      )}
    </div>
  );
}
