import { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { Form, useActionData, useNavigation } from "react-router-dom";
import Input from "../Shared/Input";
import Button from "../Shared/Button";
import SectionPicker from "../Shared/SectionPicker";
import { apiFetch } from "../api";
import styles from "./PrimaryHeader.module.css";
import PrimaryMenuLogo from "../assets/PrimaryMenuLogo.png";

const CURRENCY_OPTIONS = ["EUR", "GBP", "USD"];
const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "Gigsberg", "StubHub", "Ticombo", "HelloTickets", "LFT"];

export default function HeaderSection() {
  const actionData = useActionData();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";
  const formRef = useRef(null);
  const urlInputRef = useRef(null);
  const sectionInputRef = useRef(null);

  const panelRef = useRef(null);

  // Mobile Full-screen Modal state
  const [isMobileCreateOpen, setIsMobileCreateOpen] = useState(false);

  // Collapsible panel state with localStorage persistence (closed by default if never opened)
  const [isOpen, setIsOpen] = useState(() => {
    try {
      return localStorage.getItem("primary_input_panel_open") === "true";
    } catch {
      return false;
    }
  });

  const toggleOpen = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("primary_input_panel_open", String(next));
      } catch {}
      return next;
    });
  }, []);

  // Listen for mobile bottom bar action to open full-screen modal
  useEffect(() => {
    const handleMobileOpen = () => {
      setIsMobileCreateOpen(true);
    };

    window.addEventListener("open-create-panel", handleMobileOpen);
    return () => window.removeEventListener("open-create-panel", handleMobileOpen);
  }, []);

  // Picker state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSections, setPickerSections] = useState([]);
  const [pickerSelectedCodes, setPickerSelectedCodes] = useState([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState(null);
  const [urlValue, setUrlValue] = useState("");
  const [sectionValue, setSectionValue] = useState("");
  const [saleSite, setSaleSite] = useState("");

  // Seance states for Ticketmaster FR / SG
  const [seances, setSeances] = useState([]);
  const [seancesLoading, setSeancesLoading] = useState(false);
  const [selectedSeanceId, setSelectedSeanceId] = useState("");
  const [seancesError, setSeancesError] = useState(null);
  const [seanceDomain, setSeanceDomain] = useState(null);

  // Reset form and close mobile modal after successful submission
  useEffect(() => {
    if (navigation.state === "idle" && actionData?.created) {
      window.dispatchEvent(
        new CustomEvent("toast-success", {
          detail: { message: "Sorgu başarıyla başlatıldı" },
        })
      );
      formRef.current?.reset();
      setUrlValue("");
      setSectionValue("");
      setSaleSite("");
      setSeances([]);
      setSelectedSeanceId("");
      setIsMobileCreateOpen(false);
    }
  }, [navigation.state, actionData]);

  // Fetch sections from manifest API
  const handleHelperClick = useCallback(async () => {
    const currentUrl = urlValue.trim() || urlInputRef.current?.value?.trim();
    if (!currentUrl) return;

    const currentCodes = sectionValue
      .split(/,+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    setPickerSelectedCodes(currentCodes);

    setPickerOpen(true);
    setPickerLoading(true);
    setPickerError(null);
    setPickerSections([]);

    try {
      let fetchUrl = `/queries/manifest-sections?url=${encodeURIComponent(currentUrl)}`;
      if (selectedSeanceId) {
        fetchUrl += `&seanceId=${encodeURIComponent(selectedSeanceId)}`;
      }
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 75000);
      let res;
      try {
        res = await apiFetch(fetchUrl, { signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setPickerError(data.error || `Hata: ${res.status}`);
        return;
      }

      const data = await res.json();
      setPickerSections(data.sections || []);
    } catch (err) {
      if (err?.name === "AbortError") {
        setPickerError("Zaman aşımı — bölüm listesi alınamadı, lütfen tekrar deneyin");
      } else {
        setPickerError("Bağlantı hatası");
      }
    } finally {
      setPickerLoading(false);
    }
  }, [urlValue, sectionValue, selectedSeanceId]);

  // Add or remove section code to input
  const handleSectionSelect = useCallback((code) => {
    const upperCode = code.toUpperCase();
    setSectionValue((prev) => {
      const currentCodes = prev
        .split(/,+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);

      let newCodes;
      if (currentCodes.includes(upperCode)) {
        newCodes = currentCodes.filter((c) => c !== upperCode);
      } else {
        newCodes = [...currentCodes, upperCode];
      }
      setPickerSelectedCodes(newCodes);
      return newCodes.join(", ");
    });
  }, []);

  const handlePickerClose = useCallback(() => {
    setPickerOpen(false);
  }, []);

  // Fetch seances for Ticketmaster FR and SG URLs
  useEffect(() => {
    if (!urlValue) {
      setSeances([]);
      setSelectedSeanceId("");
      setSeancesError(null);
      setSeanceDomain(null);
      return;
    }
    const lowerUrl = urlValue.toLowerCase();
    const isFR = lowerUrl.includes("ticketmaster.fr");
    const isSG = lowerUrl.includes("ticketmaster.sg");
    if (!isFR && !isSG) {
      setSeances([]);
      setSelectedSeanceId("");
      setSeancesError(null);
      setSeanceDomain(null);
      return;
    }
    setSeanceDomain(isSG ? "SG" : "FR");

    let cancelled = false;
    async function loadSeances() {
      setSeancesLoading(true);
      setSeancesError(null);
      try {
        const res = await apiFetch(`/queries/seances?url=${encodeURIComponent(urlValue)}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          if (!cancelled) {
            setSeancesError(data.error || "Tarihler yüklenemedi. Çerezlerinizi yenilemeniz gerekebilir.");
            setSeances([]);
            setSelectedSeanceId("");
          }
          return;
        }

        if (res.ok && !cancelled) {
          const data = await res.json();
          if (Array.isArray(data.seances) && data.seances.length > 0) {
            setSeances(data.seances);
            setSeancesError(null);
            // If SG URL is /ticket/area/{slug}/{gameId}, pre-select that gameId if present
            let urlGameId = null;
            if (isSG) {
              const m = urlValue.match(/\/ticket\/(?:area|ticket)\/[^/]+\/(\d+)/i);
              if (m) urlGameId = m[1];
            }
            const urlMatched = urlGameId
              ? data.seances.find((s) => String(s.idseanc) === urlGameId)
              : null;
            const defaultSeance =
              urlMatched || data.seances.find((s) => s.hasPlacesDispo) || data.seances[0];
            if (defaultSeance && defaultSeance.idseanc) {
              setSelectedSeanceId(defaultSeance.idseanc.toString());
            }
          } else {
            setSeances([]);
            setSelectedSeanceId("");
            setSeancesError("Bu etkinlik için aktif bir tarih bulunamadı.");
          }
        }
      } catch (err) {
        console.error("Failed to load seances:", err);
        if (!cancelled) {
          setSeancesError("Bağlantı hatası: Tarihler yüklenemedi.");
        }
      } finally {
        if (!cancelled) setSeancesLoading(false);
      }
    }

    // Debounce a little bit to avoid typing requests
    const timer = setTimeout(() => {
      loadSeances();
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [urlValue]);

  const hasUrl = urlValue.trim().length > 0;

  return (
    <div ref={panelRef} className="w-full flex flex-col items-center justify-start" style={{ paddingTop: "20px", position: "relative", zIndex: 40 }}>
      <div className={styles.inputPanel}>
        {/* Panel Header Bar */}
        <div className={styles.panelHeader} onClick={toggleOpen}>
          <div className={styles.panelTitleGroup}>
            <img src={PrimaryMenuLogo} alt="Primary Menu" className={styles.panelLogo} />
            <div className={styles.panelHeading}>
              <span className={styles.panelTitle}>Primary Sorgu Başlat</span>
              <span className={styles.panelSubtitle}>Yeni birincil bilet takip isteği oluşturun</span>
            </div>
          </div>
          <button
            type="button"
            className={styles.toggleBtn}
            onClick={(e) => {
              e.stopPropagation();
              toggleOpen();
            }}
            aria-label={isOpen ? "Formu Kapat" : "Formu Aç"}
            title={isOpen ? "Formu Kapat" : "Formu Aç"}
          >
            <svg
              className={`${styles.toggleIcon} ${isOpen ? styles.toggleIconOpen : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        {/* Collapsible Form Body */}
        {isOpen && (
          <div className={styles.panelBody}>
            <Form
              ref={formRef}
              method="POST"
              className="w-full grid grid-cols-4 gap-5"
            >
              <input type="hidden" name="_action" value="create" />

              {/* Row 0: Sale Site (1 col) + Description (3 cols) */}
              <div className="col-span-1">
                <select
                  name="saleSite"
                  value={saleSite}
                  onChange={(e) => setSaleSite(e.target.value)}
                  className={`${styles.saleSiteSelect} ${!saleSite ? styles.placeholderActive : ""}`}
                >
                  <option value="" className={styles.placeholderOption}>Satış Sitesi</option>
                  {SALE_SITES.map((site) => (
                    <option key={site} value={site} className={styles.selectOption}>
                      {site}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-3">
                <Input
                  type="text"
                  name="description"
                  placeholder="Açıklama / Not"
                  required={false}
                />
              </div>

              {/* Row 1: Order No. | Event URL (2 cols) | Bölümler helper */}
              <div className="col-span-1">
                <Input
                  type="text"
                  name="orderNo"
                  placeholder="Order No."
                  required={true}
                />
              </div>

              <div className="col-span-2">
                <Input
                  ref={urlInputRef}
                  type="url"
                  name="url"
                  placeholder="Event URL"
                  required={true}
                  value={urlValue}
                  onChange={(e) => setUrlValue(e.target.value)}
                />
              </div>

              {/* Bölümler helper button — row 1, rightmost */}
              <div className="col-span-1" style={{ position: "relative", zIndex: 100 }}>
                <button
                  type="button"
                  disabled={!hasUrl || pickerLoading}
                  onClick={handleHelperClick}
                  className={`${styles.helperButton} ${hasUrl ? styles.hasUrl : ""}`}
                >
                  {pickerLoading ? (
                    "Yükleniyor..."
                  ) : (
                    <>
                      <span className={styles.helperIcon}>☰</span>
                      <span>Bölümler</span>
                    </>
                  )}
                </button>

                {/* Picker dropdown anchored to this button — opens to the right */}
                {pickerOpen && (
                  <SectionPicker
                    sections={pickerSections}
                    selectedCodes={pickerSelectedCodes}
                    loading={pickerLoading}
                    error={pickerError}
                    onSelect={handleSectionSelect}
                    onClose={handlePickerClose}
                  />
                )}
              </div>

              {/* Séance / Tarih Fetching Error Alert */}
              {seancesError && (
                <div className="col-span-4">
                  <div className={styles.seancesErrorAlert}>
                    <span className={styles.seancesErrorIcon}>⚠️</span>
                    <div className={styles.seancesErrorText}>
                      {seancesError}
                    </div>
                  </div>
                </div>
              )}

              {/* Dynamic Séance/Tarih Dropdown */}
              {seances.length > 0 && (
                <div className="col-span-4 flex flex-col gap-1.5" style={{ marginBottom: "5px" }}>
                  <label className="text-[13px] font-semibold text-[var(--text-muted)] pl-1">
                    Etkinlik Tarih Seçimi ({seanceDomain === "SG" ? "Ticketmaster SG" : "Ticketmaster FR"})
                  </label>
                  <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
                    <select
                      name="seanceId"
                      value={selectedSeanceId}
                      onChange={(e) => setSelectedSeanceId(e.target.value)}
                      className={styles.saleSiteSelect}
                      style={{ flex: 1 }}
                    >
                      {seances.map((s) => {
                        const formattedDate = new Date(s.dateSeance).toLocaleString("tr-TR", {
                          weekday: "long",
                          year: "numeric",
                          month: "long",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit"
                        });
                        return (
                          <option key={s.idseanc} value={s.idseanc}>
                            {formattedDate} {s.hasPlacesDispo ? "🟢 (Bilet Var)" : "🔴 (Tükendi)"}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="hidden"
                      name="seanceDate"
                      value={
                        (() => {
                          const matched = seances.find((s) => s.idseanc.toString() === selectedSeanceId);
                          if (!matched) return "";
                          return new Date(matched.dateSeance).toLocaleString("tr-TR", {
                            weekday: "long",
                            year: "numeric",
                            month: "long",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit"
                          });
                        })()
                      }
                    />
                  </div>
                </div>
              )}

              {/* Row 2: Min. Koltuk | Satış Fiyatı | Section No. (2 cols) */}
              <div className="col-span-1">
                <Input
                  type="number"
                  name="minSeats"
                  placeholder="Min. Koltuk"
                  required={false}
                />
                <p className={styles.helperText}>
                  Tüm ve Floor arama için: 1
                </p>
              </div>

              <div className="col-span-1">
                <div style={{ display: "flex", gap: "6px", alignItems: "stretch" }}>
                  <div style={{ flex: 1 }}>
                    <Input
                      type="number"
                      name="salePrice"
                      placeholder="Satış Fiyatı"
                      required={false}
                    />
                  </div>
                  <select
                    name="salePriceCurrency"
                    defaultValue="EUR"
                    className={styles.currencySelect}
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c} value={c} className={styles.selectOption}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="col-span-2">
                <Input
                  ref={sectionInputRef}
                  type="text"
                  name="section"
                  placeholder="Section No."
                  required={false}
                  value={sectionValue}
                  onChange={(e) => setSectionValue(e.target.value)}
                />
                <p className={styles.helperText}>
                  Boş: Tüm bölümler
                </p>
              </div>

              {/* Row 3: Max Fiyat | Öncelik | İstek Başlat — 3 cols */}
              <div className="col-span-4">
                <div style={{ display: "grid", gridTemplateColumns: "2fr 2fr 1fr", gap: "20px" }}>
                  <div>
                    <Input
                      type="number"
                      name="maxPrice"
                      placeholder="Max. Fiyat"
                      required={false}
                    />
                    <p className={styles.helperText}>
                      Boş: Herhangi fiyat
                    </p>
                  </div>

                  <div>
                    <Input
                      type="number"
                      name="priority"
                      placeholder="Öncelik (0-10)"
                      required={false}
                    />
                    <p className={styles.helperText}>
                      Varsayılan: 5
                    </p>
                  </div>

                  <div style={{ display: "flex" }}>
                    <Button disabled={isSubmitting}>
                      {isSubmitting ? "İşleniyor..." : "İstek Başlat"}
                    </Button>
                  </div>
                </div>
              </div>
            </Form>
            {actionData?.error && (
              <p className="text-red-500 text-sm mt-3">{actionData.error}</p>
            )}
          </div>
        )}
      </div>

      {/* ── Mobile Full Screen Create View (Mounted directly to body via portal) ── */}
      {isMobileCreateOpen &&
        createPortal(
          <div className={styles.mobileFullScreenView} role="dialog" aria-modal="true">
            <div className={styles.mobileModalHeader}>
              <div className={styles.mobileModalTitleGroup}>
                <img src={PrimaryMenuLogo} alt="Primary" className={styles.mobileModalLogo} />
                <span className={styles.mobileModalTitle}>Primary Sorgu Başlat</span>
              </div>
              <button
                type="button"
                className={styles.mobileCloseBtn}
                onClick={() => setIsMobileCreateOpen(false)}
              >
                ✕ Kapat
              </button>
            </div>

            <div className={styles.mobileModalBody}>
              <Form
                method="POST"
                className="w-full flex flex-col gap-3.5"
              >
                <input type="hidden" name="_action" value="create" />

                {/* Row 0: Satış Sitesi */}
                <select
                  name="saleSite"
                  value={saleSite}
                  onChange={(e) => setSaleSite(e.target.value)}
                  className={`${styles.saleSiteSelect} ${!saleSite ? styles.placeholderActive : ""}`}
                >
                  <option value="">Satış Sitesi</option>
                  {SALE_SITES.map((site) => (
                    <option key={site} value={site}>
                      {site}
                    </option>
                  ))}
                </select>

                {/* Row 1: Açıklama / Not */}
                <Input
                  type="text"
                  name="description"
                  placeholder="Açıklama / Not"
                  required={false}
                />

                {/* Row 2: Order No. */}
                <Input
                  type="text"
                  name="orderNo"
                  placeholder="Order No."
                  required={true}
                />

                {/* Row 3: Event URL */}
                <Input
                  type="url"
                  name="url"
                  placeholder="Event URL"
                  required={true}
                  value={urlValue}
                  onChange={(e) => setUrlValue(e.target.value)}
                />

                {/* Row 4: Section No. + Bölümler */}
                <div style={{ position: "relative", width: "100%" }}>
                  <div className="flex gap-2 w-full items-stretch">
                    <div className="flex-1 min-w-0">
                      <Input
                        type="text"
                        name="section"
                        placeholder="Section No."
                        required={false}
                        value={sectionValue}
                        onChange={(e) => setSectionValue(e.target.value)}
                      />
                      <p className={styles.helperText}>
                        Boş: Tüm bölümler
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!hasUrl || pickerLoading}
                      onClick={handleHelperClick}
                      className={`${styles.mobileHelperBtn} ${hasUrl ? styles.hasUrl : ""}`}
                      style={{ height: "52px" }}
                    >
                      {pickerLoading ? "..." : (
                        <>
                          <span className={styles.helperIcon}>☰</span>
                          <span>Bölümler</span>
                        </>
                      )}
                    </button>
                  </div>

                  {pickerOpen && (
                    <SectionPicker
                      sections={pickerSections}
                      selectedCodes={pickerSelectedCodes}
                      loading={pickerLoading}
                      error={pickerError}
                      onSelect={handleSectionSelect}
                      onClose={handlePickerClose}
                    />
                  )}
                </div>

                {/* Seances Error Alert */}
                {seancesError && (
                  <div className={styles.seancesErrorAlert}>
                    <span>⚠️</span>
                    <span>{seancesError}</span>
                  </div>
                )}

                {/* Ticketmaster FR / SG Seances */}
                {seances.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-[var(--text-muted)] pl-1">
                      Etkinlik Seansı ({seanceDomain === "SG" ? "Ticketmaster SG" : "Ticketmaster FR"})
                    </span>
                    <select
                      name="seanceId"
                      value={selectedSeanceId}
                      onChange={(e) => setSelectedSeanceId(e.target.value)}
                      className={styles.saleSiteSelect}
                    >
                      {seances.map((s) => (
                        <option key={s.idseanc} value={s.idseanc}>
                          {new Date(s.dateSeance).toLocaleDateString("tr-TR")} {s.hasPlacesDispo ? "🟢 (Var)" : "🔴 (Tükendi)"}
                        </option>
                      ))}
                    </select>
                    <input
                      type="hidden"
                      name="seanceDate"
                      value={
                        (() => {
                          const matched = seances.find((s) => s.idseanc.toString() === selectedSeanceId);
                          if (!matched) return "";
                          return new Date(matched.dateSeance).toLocaleString("tr-TR", {
                            weekday: "long",
                            year: "numeric",
                            month: "long",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit"
                          });
                        })()
                      }
                    />
                  </div>
                )}

                {/* Row 5: Min. Koltuk & Max. Fiyat */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Input
                      type="number"
                      name="minSeats"
                      placeholder="Min. Koltuk"
                      required={false}
                    />
                    <p className={styles.helperText}>
                      Tüm ve Floor arama için: 1
                    </p>
                  </div>
                  <div>
                    <Input
                      type="number"
                      name="maxPrice"
                      placeholder="Max. Fiyat"
                      required={false}
                    />
                    <p className={styles.helperText}>
                      Boş: Herhangi fiyat
                    </p>
                  </div>
                </div>

                {/* Row 6: Satış Fiyatı & Currency */}
                <div className="flex gap-2 w-full items-stretch">
                  <div className="flex-1 min-w-0">
                    <Input
                      type="number"
                      name="salePrice"
                      placeholder="Satış Fiyatı"
                      required={false}
                    />
                  </div>
                  <select
                    name="salePriceCurrency"
                    defaultValue="EUR"
                    className={styles.currencySelect}
                    style={{ height: "52px" }}
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Row 7: Öncelik (0-10) */}
                <div>
                  <Input
                    type="number"
                    name="priority"
                    placeholder="Öncelik (0-10)"
                    required={false}
                  />
                  <p className={styles.helperText}>
                    Varsayılan: 5
                  </p>
                </div>

                {actionData?.error && (
                  <p className="text-red-500 text-sm font-semibold">{actionData.error}</p>
                )}

                {/* Submit Button */}
                <div className="mt-2">
                  <Button disabled={isSubmitting} style={{ width: "100%", height: "52px", fontSize: "16px", fontWeight: "700" }}>
                    {isSubmitting ? "İşleniyor..." : "İSTEK BAŞLAT"}
                  </Button>
                </div>
              </Form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
