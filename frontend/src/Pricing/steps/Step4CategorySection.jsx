import { useCallback, useEffect, useRef } from "react";
import { apiFetch } from "../../api";
import { sourceOf } from "../utils/platformMatching";
import {
  targetPlatforms,
  manifestParams,
  step4Key,
  initialCategories,
  autoMatchTargets,
} from "../utils/step4";
import Stage1SourcePicker from "./step4/Stage1SourcePicker";
import Stage2CrossMatchReview from "./step4/Stage2CrossMatchReview";
import stepStyles from "./Steps.module.css";

async function fetchManifest(platform, { eventUrl, seanceId, mapUrl }) {
  const params = new URLSearchParams({ platform, eventUrl });
  if (seanceId) params.set("seanceId", seanceId);
  if (mapUrl) params.set("mapUrl", mapUrl);
  const res = await apiFetch(`/pricing/manifest?${params}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return { categories: body.categories || [], loose: body.loose || [] };
}

/** Adım 4 — Kategori ve Section seçimi (§2.4): manifestleri yükler, iki aşamayı yönetir */
export default function Step4CategorySection({ state, dispatch }) {
  const source = sourceOf(state);
  const targets = targetPlatforms(state);
  const key = step4Key(state);
  const s4 = state.step4;
  const startedKeyRef = useRef(null);

  const update = useCallback(
    (updater, forKey = s4?.key) => dispatch({ type: "STEP4_UPDATE", key: forKey, updater }),
    [dispatch, s4?.key]
  );

  const loadManifest = useCallback(
    (platform, forKey) => {
      const setManifest = (m) =>
        dispatch({
          type: "STEP4_UPDATE",
          key: forKey,
          updater: (prev) => ({ ...prev, manifests: { ...prev.manifests, [platform]: m } }),
        });
      setManifest({ status: "loading", tree: null, error: null });
      fetchManifest(platform, manifestParams(state, platform))
        .then((tree) => setManifest({ status: "ready", tree, error: null }))
        .catch((err) => setManifest({ status: "error", tree: null, error: err.message }));
    },
    [dispatch, state]
  );

  // İlk giriş veya Adım 3 çıktısı değişti → sıfırla, tüm manifestleri paralel çek (§2.4.7: sadece bulunan siteler)
  useEffect(() => {
    if (!key || s4?.key === key || startedKeyRef.current === key) return;
    startedKeyRef.current = key;
    const all = [source, ...targets];
    dispatch({
      type: "STEP4_RESET",
      step4: {
        key,
        stage: 1,
        initialized: false,
        manifests: Object.fromEntries(all.map((p) => [p, { status: "loading", tree: null, error: null }])),
        categories: [],
        activeCategoryId: null,
        reviewIndex: 0,
        visited: [],
      },
    });
    all.forEach((p) => loadManifest(p, key));
  }, [key, s4?.key, source, targets, dispatch, loadManifest]);

  // Düzenleme modu: kategoriler kayıttan geldi, yalnızca manifestleri çek
  useEffect(() => {
    if (!s4?.pendingLoad || s4.key !== key || startedKeyRef.current === key) return;
    startedKeyRef.current = key;
    update((prev) => ({ ...prev, pendingLoad: false }));
    Object.keys(s4.manifests).forEach((p) => loadManifest(p, s4.key));
  }, [s4?.pendingLoad, s4?.key, s4?.manifests, key, update, loadManifest]);

  // Kaynak manifest geldi → başlangıç kategorileri
  const sourceManifest = s4?.manifests?.[source];
  useEffect(() => {
    if (!s4 || s4.initialized || sourceManifest?.status !== "ready") return;
    update((prev) => {
      const categories = initialCategories(prev.manifests[source].tree);
      const firstIncluded = categories.find((c) => c.included) || categories[0];
      return { ...prev, initialized: true, categories, activeCategoryId: firstIncluded?.id || null };
    });
  }, [s4, sourceManifest?.status, source, update]);

  // Aşama 2'deyken geç gelen hedef manifestleri için otomatik eşleştirme
  const readySignature = targets.map((p) => `${p}:${s4?.manifests?.[p]?.status}`).join(",");
  useEffect(() => {
    if (s4?.stage !== 2) return;
    update((prev) => autoMatchTargets(prev, targets, source));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnızca manifest durumları değişince
  }, [s4?.stage, readySignature]);

  // Kontrol için etkinliğin her sitedeki sayfası (Adım 2/3'te bulunan veya yapıştırılan link)
  const siteUrls = Object.fromEntries([source, ...targets].map((p) => [p, manifestParams(state, p).eventUrl]));

  if (!s4 || s4.key !== key) {
    return <div className={stepStyles.hint}>Manifestler hazırlanıyor…</div>;
  }

  const retry = (platform) => loadManifest(platform, s4.key);

  return s4.stage === 1 ? (
    <Stage1SourcePicker step4={s4} source={source} siteUrl={siteUrls[source]} onChange={update} onRetry={() => retry(source)} />
  ) : (
    <Stage2CrossMatchReview
      step4={s4}
      targets={targets}
      source={source}
      siteUrls={siteUrls}
      onChange={update}
      onRetry={retry}
      onBackToSource={() => update((prev) => ({ ...prev, stage: 1 }))}
    />
  );
}
