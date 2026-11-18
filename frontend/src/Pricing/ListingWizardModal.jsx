import { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../api";
import { useWizardState, WIZARD_STEPS, EDIT_FIRST_STEP, isWizardDirty, canProceed } from "./useWizardState";
import Step1EventType from "./steps/Step1EventType";
import Step2EventSearch from "./steps/Step2EventSearch";
import Step3CrossPlatformLinks from "./steps/Step3CrossPlatformLinks";
import Step4CategorySection from "./steps/Step4CategorySection";
import Step5PricingAndNotes from "./steps/Step5PricingAndNotes";
import Step6BrokerSelection from "./steps/Step6BrokerSelection";
import ListingSelector from "./steps/ListingSelector";
import { buildListingPayload } from "./utils/listingPayload";
import { buildUpdatePayload, loadListingForEdit } from "./utils/editListing";
import { targetPlatforms, autoMatchTargets, includedCategories } from "./utils/step4";
import { sourceOf } from "./utils/platformMatching";
import styles from "./ListingWizardModal.module.css";

const PRIMARY_LABEL = {
  1: "Devam Et",
  2: "Onayla ve Devam Et",
  3: "Onayla ve Devam Et",
  4: "Onayla ve Devam Et",
  5: "Devam Et",
};

/**
 * Adım 6 — yeni ilanda POST /api/pricing-listings (§2.6.3), düzenlemede
 * PATCH /api/pricing-listings/:listingId (§3.1.5). Hata olursa modal açık kalır, veri kaybolmaz.
 */
async function submitListing(state, dispatch, onSaved) {
  const editing = state.editing;
  dispatch({ type: "UPDATE_STEP6", patch: { submitting: true, error: null } });
  try {
    const res = await apiFetch(editing ? `/pricing-listings/${encodeURIComponent(editing.listingId)}` : "/pricing-listings", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editing ? buildUpdatePayload(state) : buildListingPayload(state)),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error("Bu işlem için yönetici girişi yapmanız gerekiyor (sol menüden giriş yapın).");
    if (!res.ok) throw new Error(body.error || `Kayıt başarısız (HTTP ${res.status})`);
    onSaved({ listingId: body.listingId, mode: editing ? "edit" : "create" });
  } catch (err) {
    dispatch({ type: "UPDATE_STEP6", patch: { submitting: false, error: err.message || "Ağ hatası — tekrar deneyin." } });
  }
}

/**
 * Footer butonları. Adım 4 iki aşamalıdır (§2.4.2): Aşama 1'de ana buton Aşama 2'ye geçirir,
 * Aşama 2'de "Geri" Aşama 1'e döner.
 */
function footerActions(state, dispatch, onSaved) {
  const isEdit = Boolean(state.editing);
  const defaults = {
    backDisabled: state.step === (isEdit ? EDIT_FIRST_STEP : 1),
    onBack: () => dispatch({ type: "BACK" }),
    nextLabel: (isEdit && state.step === 4 ? "Devam Et" : PRIMARY_LABEL[state.step]) || "Devam Et",
    nextDisabled: !canProceed(state),
    onNext: () => dispatch({ type: "NEXT" }),
  };

  if (state.step === 6) {
    return {
      ...defaults,
      backDisabled: state.step6.submitting,
      nextLabel: state.step6.submitting ? "Kaydediliyor…" : isEdit ? "Onayla" : "İlanı Oluştur",
      onNext: () => submitListing(state, dispatch, onSaved),
    };
  }

  const s4 = state.step4;
  if (state.step !== 4 || !s4) return defaults;

  const source = sourceOf(state);
  const setStage = (updater) => dispatch({ type: "STEP4_UPDATE", key: s4.key, updater });

  if (s4.stage === 1) {
    return {
      ...defaults,
      nextLabel: "Eşleştirmeleri İncele",
      nextDisabled: s4.manifests[source]?.status !== "ready" || includedCategories(s4).length === 0,
      onNext: () => {
        const targets = targetPlatforms(state);
        setStage((prev) =>
          autoMatchTargets(
            // Düzenlemede siteler kayıtlı eşleşmelerle gelir; tekrar gezmek zorunlu değil
            { ...prev, stage: 2, reviewIndex: 0, visited: isEdit ? targets : targets.slice(0, 1) },
            targets,
            source
          )
        );
      },
    };
  }

  return {
    ...defaults,
    backDisabled: false,
    onBack: () => setStage((prev) => ({ ...prev, stage: 1 })),
  };
}

/**
 * @param {object} props
 * @param {"create"|"edit"} props.mode
 * @param {string} [props.editListingId] - verilirse ilan seçimi atlanır, bu ilan yüklenir
 * @param {number} [props.editStep] - düzenlemenin açılacağı adım (varsayılan 4)
 */
export default function ListingWizardModal({ mode, editListingId = null, editStep = null, onClose, onSaved }) {
  const [state, dispatch] = useWizardState(mode);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [preloadError, setPreloadError] = useState(null);

  // Karttan gelen düzenleme: ilan seçim ekranı olmadan doğrudan ilgili adımda aç
  useEffect(() => {
    if (mode !== "edit" || !editListingId) return;
    let cancelled = false;
    loadListingForEdit(editListingId)
      .then((loaded) => !cancelled && dispatch({ type: "LOAD_LISTING", state: loaded, step: editStep }))
      .catch((err) => !cancelled && setPreloadError(`İlan yüklenemedi: ${err.message}`));
    return () => {
      cancelled = true;
    };
  }, [mode, editListingId, editStep, dispatch]);

  const requestClose = useCallback(() => {
    if (isWizardDirty(state)) setConfirmingClose(true);
    else onClose();
  }, [state, onClose]);

  // Escape → kapatma isteği; arka plan kaydırmasını kilitle
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (confirmingClose) setConfirmingClose(false);
      else requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestClose, confirmingClose]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const isEdit = mode === "edit";
  // Düzenleme modunda önce ilan seçilir (§3.1.1)
  const selecting = isEdit && !state.editing;
  const currentStep = WIZARD_STEPS[state.step - 1];
  const footer = footerActions(state, dispatch, onSaved);

  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="wizard-title">
      <div className={styles.modal}>
        {/* ── Header ── */}
        <div className={styles.header}>
          <div className={styles.headingGroup}>
            <span className={styles.kicker}>{isEdit ? "İlan Düzenle" : "Yeni İlan"}</span>
            <span className={styles.title} id="wizard-title">
              {selecting ? (editListingId ? "İlan yükleniyor" : "Düzenlenecek ilanı seçin") : `Adım ${state.step}: ${currentStep.label}`}
            </span>
          </div>
          <button type="button" className={styles.closeBtn} onClick={requestClose} aria-label="Kapat" title="Kapat">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* ── Stepper ── */}
        {!selecting && (
          <ol className={styles.stepper}>
            {WIZARD_STEPS.map((s) => {
              const isActive = s.id === state.step;
              const isDone = !isActive && s.id < state.maxReachedStep;
              // Düzenlemede Adım 1–3 kayıttan gelir, değiştirilemez
              const isReachable = s.id <= state.maxReachedStep && !(state.editing && s.id < EDIT_FIRST_STEP);
              return (
                <li key={s.id} className={styles.stepItem}>
                  <button
                    type="button"
                    className={`${styles.stepBtn} ${isActive ? styles.stepActive : ""} ${isDone ? styles.stepDone : ""}`}
                    disabled={!isReachable || isActive}
                    onClick={() => dispatch({ type: "GO_TO_STEP", step: s.id })}
                  >
                    <span className={styles.stepDot}>{isDone ? "✓" : s.id}</span>
                    <span className={styles.stepLabel}>{s.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        {/* ── Body ── */}
        <div className={styles.body}>
          {selecting && editListingId ? (
            <div className={preloadError ? styles.preloadError : styles.preloadInfo} role={preloadError ? "alert" : "status"}>
              {preloadError || "İlan yükleniyor…"}
            </div>
          ) : selecting ? (
            <ListingSelector dispatch={dispatch} />
          ) : state.step === 1 ? (
            <Step1EventType
              value={state.eventType}
              sourceSite={state.sourceSite}
              onSelect={(eventType) => dispatch({ type: "SELECT_EVENT_TYPE", eventType })}
              onSelectSource={(sourceSite) => dispatch({ type: "SELECT_SOURCE_SITE", sourceSite })}
            />
          ) : state.step === 2 ? (
            <Step2EventSearch state={state} dispatch={dispatch} />
          ) : state.step === 3 ? (
            <Step3CrossPlatformLinks state={state} dispatch={dispatch} />
          ) : state.step === 4 ? (
            <Step4CategorySection state={state} dispatch={dispatch} />
          ) : state.step === 5 ? (
            <Step5PricingAndNotes state={state} dispatch={dispatch} />
          ) : (
            <Step6BrokerSelection state={state} dispatch={dispatch} />
          )}
        </div>

        {/* ── Footer ── */}
        {!selecting && (
          <div className={styles.footer}>
            <div className={styles.footerNav}>
              <button type="button" className={styles.backBtn} onClick={footer.onBack} disabled={footer.backDisabled}>
                ← Geri
              </button>
              <button type="button" className={styles.nextBtn} onClick={footer.onNext} disabled={footer.nextDisabled}>
                {footer.nextLabel} →
              </button>
            </div>
          </div>
        )}

        {/* ── Kapatma onayı ── */}
        {confirmingClose && (
          <div className={styles.confirmLayer}>
            <div className={styles.confirmBox} role="alertdialog" aria-labelledby="wizard-close-title">
              <span className={styles.confirmTitle} id="wizard-close-title">
                {isEdit ? "Düzenleme kapatılsın mı?" : "İlan sihirbazı kapatılsın mı?"}
              </span>
              <span className={styles.confirmText}>
                {isEdit ? "Yaptığınız değişiklikler kaydedilmeyecek." : "Girdiğiniz bilgiler kaydedilmeyecek ve silinecek."}
              </span>
              <div className={styles.confirmActions}>
                <button type="button" className={styles.backBtn} onClick={() => setConfirmingClose(false)} autoFocus>
                  Devam Et
                </button>
                <button type="button" className={styles.dangerBtn} onClick={onClose}>
                  Kapat
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
