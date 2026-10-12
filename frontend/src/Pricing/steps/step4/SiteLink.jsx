import styles from "./Step4.module.css";

/** Etkinliğin ilgili sitedeki sayfasını yeni sekmede açar (kategori/blok kontrolü için) */
export default function SiteLink({ url }) {
  if (!url) return null;
  return (
    <a className={styles.siteLinkBtn} href={url} target="_blank" rel="noopener noreferrer" title={url}>
      Sitede Aç
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
      </svg>
    </a>
  );
}
