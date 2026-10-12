import { useMemo } from "react";
import { PLATFORM_META } from "../../utils/platformMatching";
import { flattenTree, coreBlock } from "../../utils/sectionMatching";
import { categoryCores, includedCategories } from "../../utils/step4";
import SectionChecklist from "./SectionChecklist";
import SiteLink from "./SiteLink";
import stepStyles from "../Steps.module.css";
import styles from "./Step4.module.css";

/** Eşleşme durumunu kısa nota çevirir (kart noktası + panel rozeti) */
function matchNote(target) {
  if (!target) return { text: "Eşleştiriliyor…", tone: "muted" };
  if (!target.sections?.length) return { text: "Bu sitede takip edilmeyecek", tone: "bad" };
  if (target.saved) return { text: "Kayıtlı eşleşme", tone: "good" };
  if (target.touched) return { text: "Elle düzenlendi", tone: "manual" };
  if (target.method === "blocks" && target.categoryWide) return { text: "Kategori geneli + satıştaki bloklar", tone: "good" };
  if (target.method === "blocks")
    return { text: `Blok kesişimi %${Math.round(target.overlap * 100)}`, tone: target.overlap >= 0.7 ? "good" : "warn" };
  if (target.method === "name") return { text: "İsim eşleşmesi — blokları kontrol edin", tone: "warn" };
  return { text: "Eşleşme bulunamadı", tone: "bad" };
}

/**
 * Aşama 2 — Diğer sitelerin kategori & blok eşleşmelerini sırayla doğrulama (§2.4.2-B).
 * Düzen Aşama 1 ile aynıdır: üstte kategori kartları, altta seçili kategorinin blok listesi.
 */
export default function Stage2CrossMatchReview({ step4, targets, source, siteUrls = {}, onChange, onRetry, onBackToSource }) {
  const index = Math.min(step4.reviewIndex, Math.max(targets.length - 1, 0));
  const platform = targets[index];
  const categories = includedCategories(step4);
  const prevPlatform = index > 0 ? targets[index - 1] : null;
  const nextPlatform = index < targets.length - 1 ? targets[index + 1] : null;

  const goTo = (i) =>
    onChange((prev) => ({
      ...prev,
      reviewIndex: i,
      visited: prev.visited.includes(targets[i]) ? prev.visited : [...prev.visited, targets[i]],
    }));

  if (!targets.length) {
    return (
      <div className={stepStyles.stepRoot}>
        <div className={stepStyles.hint}>
          Adım 3&apos;te başka platform dahil edilmedi; yalnızca {PLATFORM_META[source].label} takip edilecek. Devam edebilirsiniz.
        </div>
      </div>
    );
  }

  const prevMeta = PLATFORM_META[prevPlatform || source];
  const nextMeta = nextPlatform ? PLATFORM_META[nextPlatform] : null;

  return (
    <div className={`${stepStyles.stepRoot} ${styles.stage2}`}>
      {/* ── Site çubuğu: adım çizgisine yapışık, kenardan kenara; uçlarda önceki / sonraki ── */}
      <div className={styles.siteBar}>
        <button
          type="button"
          className={`${styles.siteNav} ${styles.siteNavPrev}`}
          onClick={() => (prevPlatform ? goTo(index - 1) : onBackToSource())}
          title={prevPlatform ? `Önceki: ${prevMeta.label}` : `Kaynak seçimine dön (${prevMeta.label})`}
          aria-label={prevPlatform ? `Önceki site: ${prevMeta.label}` : "Kaynak seçimine dön"}
        >
          <NavIcon kind="prev" />
        </button>

        {targets.map((p, i) => {
          const visited = step4.visited.includes(p);
          const state = i === index ? styles.siteSegActive : visited ? styles.siteSegVisited : styles.siteSegPending;
          return (
            <button
              key={p}
              type="button"
              className={`${styles.siteSeg} ${state}`}
              onClick={() => goTo(i)}
              disabled={!visited && i !== index}
              title={visited || i === index ? PLATFORM_META[p].label : `${PLATFORM_META[p].label} — sırası gelince açılır`}
            >
              <img src={PLATFORM_META[p].logo} alt="" className={styles.siteSegLogo} />
              <span className={styles.siteSegLabel}>{PLATFORM_META[p].label}</span>
            </button>
          );
        })}

        <button
          type="button"
          className={`${styles.siteNav} ${styles.siteNavNext}`}
          onClick={() => goTo(index + 1)}
          disabled={!nextPlatform}
          title={nextMeta ? `Sonraki: ${nextMeta.label}` : "Tüm siteler kontrol edildi"}
          aria-label={nextMeta ? `Sonraki site: ${nextMeta.label}` : "Tüm siteler kontrol edildi"}
        >
          <NavIcon kind={nextMeta ? "next" : "done"} />
        </button>
      </div>

      <PlatformReview
        key={platform}
        platform={platform}
        manifest={step4.manifests[platform]}
        siteUrl={siteUrls[platform]}
        sourceTree={step4.manifests[source]?.tree}
        categories={categories}
        activeId={step4.activeReviewCategoryId}
        onSelectCategory={(id) => onChange((prev) => ({ ...prev, activeReviewCategoryId: id }))}
        onRetry={() => onRetry(platform)}
        onPatchTarget={(catId, patch) =>
          onChange((prev) => ({
            ...prev,
            categories: prev.categories.map((c) =>
              c.id === catId
                ? { ...c, targets: { ...c.targets, [platform]: { ...c.targets[platform], ...patch, touched: true, saved: false } } }
                : c
            ),
          }))
        }
      />

      {/* Alt kısımda da bir sonraki siteye geçiş (uzun listelerde yukarı kaydırmamak için) */}
      {nextMeta && (
        <button type="button" className={styles.nextSiteBtn} onClick={() => goTo(index + 1)}>
          <span>Sonraki site:</span>
          <img src={nextMeta.logo} alt="" className={styles.siteSegLogo} />
          <b>{nextMeta.label}</b>
          <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );
}

/* ── Aktif site: kategori kartları + seçili kategorinin paneli ── */
function PlatformReview({ platform, manifest, siteUrl, sourceTree, categories, activeId, onSelectCategory, onRetry, onPatchTarget }) {
  const meta = PLATFORM_META[platform];
  const rows = useMemo(() => flattenTree(manifest?.tree), [manifest?.tree]);
  const targetCats = manifest?.tree?.categories || [];
  const active = categories.find((c) => c.id === activeId) || categories[0];

  return (
    <div className={styles.platformReview}>
      <div className={styles.platformHeader}>
        <img src={meta.logo} alt="" className={styles.logo} />
        <span className={styles.platformTitle}>{meta.label}</span>
        <span className={styles.platformKind}>{meta.kind}</span>
        <span className={styles.platformHeaderEnd}>
          {manifest?.status === "ready" && (
            <span className={styles.platformCount}>
              {targetCats.length ? `${targetCats.length} kategori · ` : ""}
              {rows.length} blok
            </span>
          )}
          <SiteLink url={siteUrl} />
        </span>
      </div>

      {manifest?.status === "loading" && (
        <div className={styles.loadingBox}>
          <span className={styles.spinner} aria-hidden="true" /> {meta.label} manifesti yükleniyor…
        </div>
      )}
      {manifest?.status === "error" && (
        <div className={styles.errorBox}>
          <span>Manifest alınamadı: {manifest.error}. Blokları elle ekleyebilirsiniz.</span>
          <button type="button" className={styles.textBtn} onClick={onRetry}>
            Tekrar Dene
          </button>
        </div>
      )}

      {manifest?.status !== "loading" && (
        <>
          {/* Kategori kartları: kaynak kategori → bu sitedeki karşılığı */}
          <div className={styles.categoryGrid}>
            {categories.map((c) => {
              const t = c.targets[platform];
              const note = matchNote(t);
              return (
                <div
                  key={c.id}
                  className={`${styles.categoryChip} ${c.id === active?.id ? styles.categoryChipActive : ""}`}
                  onClick={() => onSelectCategory(c.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && onSelectCategory(c.id)}
                  title={note.text}
                >
                  <span className={`${styles.toneDot} ${styles[`tone_${note.tone}`]}`} aria-hidden="true" />
                  <span className={styles.chipText}>
                    <span className={styles.chipName}>{c.name}</span>
                    <span className={styles.chipMeta}>
                      {t?.originalCategory ? `→ ${t.originalCategory} · ` : ""}
                      {t?.sections?.length || 0} blok
                    </span>
                  </span>
                </div>
              );
            })}
          </div>

          {active && (
            <CategoryPanel
              key={`${platform}-${active.id}`}
              category={active}
              platform={platform}
              sourceCores={categoryCores(active, sourceTree)}
              target={active.targets[platform]}
              targetCats={targetCats}
              rows={rows}
              allowManual={manifest?.status === "error" || rows.length === 0}
              onPatch={(patch) => onPatchTarget(active.id, patch)}
            />
          )}
        </>
      )}
    </div>
  );
}

/* ── Seçili kategori: hedef kategori + blok listesi (Aşama 1 ile aynı düzen) ── */
function CategoryPanel({ category, platform, sourceCores, target, targetCats, rows, allowManual, onPatch }) {
  const sections = target?.sections || [];
  const note = matchNote(target);

  const selectCategory = (name) => {
    const tc = targetCats.find((c) => c.name === name);
    if (!tc) return onPatch({ originalCategory: null });
    const cores = new Set(sourceCores);
    // Seçilen kategoride kaynakla örtüşen bloklar; hiç yoksa kategorinin tamamı
    const overlapping = tc.sections.filter((s) => cores.has(coreBlock(s.name || s.code, tc.name))).map((s) => s.code);
    const picked = overlapping.length ? overlapping : tc.sections.map((s) => s.code);
    onPatch({ originalCategory: name, sections: picked.length ? picked : tc.code ? [tc.code] : [] });
  };

  const toggle = (code) =>
    onPatch({ sections: sections.includes(code) ? sections.filter((x) => x !== code) : [...sections, code] });

  return (
    <div className={styles.pickerPanel}>
      <div className={styles.panelHead}>
        <div className={styles.panelSource}>
          <span className={styles.fieldLabel}>Kaynak kategori</span>
          <span className={styles.panelSourceName}>{category.name}</span>
          <span className={styles.chipMeta}>{category.sections.length} kaynak blok</span>
        </div>
        <span className={styles.matchArrow} aria-hidden="true">→</span>
        <div className={styles.panelTarget}>
          <span className={styles.fieldLabel}>{PLATFORM_META[platform].label} kategorisi</span>
          {targetCats.length ? (
            <div className={styles.selectWrap}>
              <select className={styles.select} value={target?.originalCategory || ""} onChange={(e) => selectCategory(e.target.value)}>
                <option value="">— Kategori yok —</option>
                {targetCats.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.sections.length} blok)
                  </option>
                ))}
              </select>
              <svg className={styles.selectChevron} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </div>
          ) : (
            <span className={styles.noCategory}>Bu site kategori vermiyor — bloklar numaradan eşleştirildi</span>
          )}
        </div>
        <span className={`${styles.note} ${styles[`note_${note.tone}`]}`}>{note.text}</span>
      </div>

      <SectionChecklist
        rows={rows}
        selected={sections}
        onToggle={toggle}
        onClearAll={() => onPatch({ sections: [] })}
        homeCategory={target?.originalCategory || null}
        allowManual={allowManual}
        searchName={`wizard-target-search-${platform}`}
      />
    </div>
  );
}

const NAV_ICON_PATHS = {
  prev: <path d="M19 12H5m6-6-6 6 6 6" />,
  next: <path d="M5 12h14m-6-6 6 6-6 6" />,
  done: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.2 2.4 2.4 4.6-4.9" />
    </>
  ),
};

function NavIcon({ kind }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {NAV_ICON_PATHS[kind]}
    </svg>
  );
}
