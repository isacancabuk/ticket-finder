import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../AuthContext";
import EventPrepMenuLogo from "../assets/EventPrepMenuLogo.svg";
import { eventPrepApi } from "./eventPrepApi";
import TemplateList from "./TemplateList";
import TemplateEditor from "./TemplateEditor";
import NewTemplateModal from "./NewTemplateModal";
import ui from "./EventPrepPage.module.css";

/**
 * Etkinlik Hazırlık: şablon listesi + şablon düzenleme (?t=<şablon id>).
 * Kararlar: docs/event-prep/README.md, backend: docs/event-prep/backend.md
 */
export default function EventPrepPage() {
  const { token } = useAuth();
  const [params, setParams] = useSearchParams();
  const templateId = params.get("t");
  const [templates, setTemplates] = useState(null); // null = yükleniyor
  const [loadError, setLoadError] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState(null); // kopyalama raporu
  const [toast, setToast] = useState(null);

  const fetchList = useCallback(async () => {
    try {
      setTemplates(await eventPrepApi.list());
      setLoadError(null);
    } catch (err) {
      setLoadError(err.status === 401 ? "unauthorized" : err.message);
      setTemplates([]);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setTemplates([]);
      setLoadError("unauthorized");
      return;
    }
    if (!templateId) fetchList();
  }, [token, templateId, fetchList]);

  useEffect(() => {
    const open = () => !templateId && setCreateOpen(true);
    window.addEventListener("open-create-panel", open);
    return () => window.removeEventListener("open-create-panel", open);
  }, [templateId]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const openTemplate = useCallback(
    (id, unmatched = null) => {
      setNotice(unmatched);
      setParams({ t: id });
    },
    [setParams]
  );

  const back = useCallback(
    ({ force, dirty } = {}) => {
      if (!force && dirty && !window.confirm("Kaydedilmemiş değişiklikler var. Çıkılsın mı?")) return;
      setNotice(null);
      setParams({});
    },
    [setParams]
  );

  const showToast = useCallback((t) => setToast(t), []);

  return (
    <div className={`${ui.page} pt-0 pb-0 px-3 md:py-6 md:px-8`}>
      {!templateId && (
      <div className={ui.headerSection}>
        <div className={ui.headerPanel}>
          <div className={ui.titleGroup}>
            <img src={EventPrepMenuLogo} alt="Etkinlik Hazırlık" className={ui.logo} />
            <div className={ui.heading}>
              <span className={ui.title}>Etkinlik Hazırlık</span>
              <span className={ui.subtitle}>
                Mekanın kategori ve bloklarını çıkarın, blokları fiyat gruplarına ayırın, şablonu ilanlara hazırlayın
              </span>
            </div>
          </div>
          {!templateId && token && (
            <button type="button" className={ui.btnPrimary} onClick={() => setCreateOpen(true)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              Yeni şablon
            </button>
          )}
        </div>
      </div>
      )}

      <div className={templateId ? ui.containerWide : ui.container}>
        {loadError === "unauthorized" ? (
          <div className={ui.emptyState}>
            <span className={ui.emptyTitle}>Giriş yapın</span>
            <span className={ui.emptySubtitle}>Şablonları görmek için sol menüden giriş yapın.</span>
          </div>
        ) : templateId ? (
          <TemplateEditor
            key={templateId}
            templateId={templateId}
            notice={notice}
            onDismissNotice={() => setNotice(null)}
            onBack={back}
            onOpenTemplate={openTemplate}
            onToast={showToast}
          />
        ) : loadError ? (
          <div className={ui.emptyState}>
            <span className={ui.emptyTitle}>Şablonlar yüklenemedi</span>
            <span className={ui.emptySubtitle}>{loadError}</span>
          </div>
        ) : templates === null ? (
          <div className={ui.emptyState}>
            <span className={ui.emptySubtitle}>Şablonlar yükleniyor…</span>
          </div>
        ) : templates.length === 0 ? (
          <div className={ui.emptyState}>
            <span className={ui.emptyTitle}>Henüz şablon yok</span>
            <span className={ui.emptySubtitle}>Bir TixStock etkinliği seçerek ilk şablonu oluşturun.</span>
            <button type="button" className={ui.btnPrimary} onClick={() => setCreateOpen(true)} style={{ marginTop: 10 }}>
              Yeni şablon
            </button>
          </div>
        ) : (
          <TemplateList templates={templates} onOpen={(id) => openTemplate(id)} />
        )}
      </div>

      {createOpen && (
        <NewTemplateModal
          onClose={() => setCreateOpen(false)}
          onCreated={(t) => {
            setCreateOpen(false);
            setToast("Şablon oluşturuldu");
            openTemplate(t.id);
          }}
        />
      )}

      {toast && (
        <div className={`${ui.toast} ${toast.error ? ui.toastError : ""}`} role="status">
          {toast.message || toast}
        </div>
      )}
    </div>
  );
}
