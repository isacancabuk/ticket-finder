import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../api";
import { useAuth } from "../AuthContext";
import PricingHeader from "./PricingHeader";
import ListingWizardModal from "./ListingWizardModal";
import ListingCard from "./card/ListingCard";
import ListingQueryModal from "./modal/ListingQueryModal";
import styles from "./PricingPage.module.css";

/** Karttaki "İlan Fiyatı Düzenle" sihirbazı bu adımda açar (5: Fiyatlar) */
const PRICE_STEP = 5;

/** Liste 30 sn'de bir yenilenir (backend-scheduler.md §12 Karar 5) */
const REFRESH_MS = 30 * 1000;

export default function PricingPage() {
  const { token, user, isAdmin } = useAuth();
  const [busyId, setBusyId] = useState(null);
  // null = kapalı; { mode: "create" | "edit", listingId?, step? } = açık
  const [wizard, setWizard] = useState(null);
  const [listings, setListings] = useState(null); // null = yükleniyor
  const [loadError, setLoadError] = useState(null);
  const [toast, setToast] = useState(null);
  const [openListingId, setOpenListingId] = useState(null); // query modal'ı açık olan kart

  const openCreate = useCallback(() => setWizard({ mode: "create" }), []);
  const openEdit = useCallback(() => setWizard({ mode: "edit" }), []);
  const openEditPrices = useCallback((listingId) => setWizard({ mode: "edit", listingId, step: PRICE_STEP }), []);
  const closeWizard = useCallback(() => setWizard(null), []);

  const fetchListings = useCallback(async () => {
    try {
      const res = await apiFetch("/pricing-listings");
      if (res.status === 401) {
        setListings([]);
        setLoadError("unauthorized");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setListings(await res.json());
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
    }
  }, []);

  // Giriş yapılınca / çıkılınca yeniden yükle; girişliyken 30 sn'de bir yenile (sıralama backend'den)
  useEffect(() => {
    if (!token) {
      setListings([]);
      setLoadError("unauthorized");
      return;
    }
    setListings(null);
    fetchListings();
    const timer = setInterval(fetchListings, REFRESH_MS);
    return () => clearInterval(timer);
  }, [token, fetchListings]);

  /** Admin her ilanı, broker yalnızca kendi ilanını değiştirebilir (§12 Karar 7) */
  const canModify = useCallback(
    (listing) => Boolean(token) && (user?.role !== "broker" || user?.name === listing.brooker),
    [token, user]
  );

  const runAction = useCallback(
    async (listingId, path, options, successMessage) => {
      setBusyId(listingId);
      try {
        const res = await apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}${path}`, options);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        setToast(successMessage);
        await fetchListings();
      } catch (err) {
        setToast({ message: `İşlem başarısız: ${err.message}`, error: true });
      } finally {
        setBusyId(null);
      }
    },
    [fetchListings]
  );

  const checkNow = useCallback(
    (listingId) => runAction(listingId, "/check-now", { method: "POST" }, "Kontrol sıraya alındı; sonuçlar birkaç dakika içinde gelir"),
    [runAction]
  );

  const toggleNotify = useCallback(
    (listingId, telegramNotify) =>
      runAction(
        listingId,
        "/notify",
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ telegramNotify }) },
        telegramNotify ? "Bildirimler açıldı" : "Bildirimler kapatıldı"
      ),
    [runAction]
  );

  const toggleCondition = useCallback(
    (listingId, condition, telegramMutedConditions) =>
      runAction(
        listingId,
        "/notify",
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ telegramMutedConditions }) },
        telegramMutedConditions.includes(condition) ? "Koşulun bildirimi kapatıldı" : "Koşulun bildirimi açıldı"
      ),
    [runAction]
  );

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

  const openListing = listings?.find((l) => l.listingId === openListingId) || null;

  return (
    <div className="w-full flex flex-col items-center pt-0 pb-0 px-3 md:py-6 md:px-8">
      <PricingHeader onCreate={openCreate} onEdit={openEdit} />

      {loadError === "unauthorized" ? (
        <div className={styles.emptyState}>
          <span className={styles.emptyTitle}>Giriş yapın</span>
          <span className={styles.emptySubtitle}>
            İlanları görmek için sol menüden kullanıcı adınız ve şifrenizle giriş yapın.
          </span>
        </div>
      ) : loadError ? (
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
            <ListingCard
              key={l.listingId}
              listing={l}
              canModify={canModify(l)}
              busy={busyId === l.listingId}
              onOpen={setOpenListingId}
              onEditPrices={openEditPrices}
              onCheckNow={checkNow}
              onToggleNotify={toggleNotify}
              onToggleCondition={toggleCondition}
            />
          ))}
        </div>
      )}

      {openListingId && (
        <ListingQueryModal
          key={openListingId}
          listingId={openListingId}
          initialListing={openListing}
          canModify={Boolean(openListing && canModify(openListing))}
          isAdmin={isAdmin}
          onClose={() => setOpenListingId(null)}
          onEditPrices={(id) => {
            setOpenListingId(null);
            openEditPrices(id);
          }}
          onChanged={() => fetchListings()}
        />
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
        <div className={`${styles.toast} ${toast.error ? styles.toastError : ""}`} role="status">
          {toast.error ? `⚠ ${toast.message}` : `✓ ${toast.message || toast}`}
        </div>
      )}
    </div>
  );
}
