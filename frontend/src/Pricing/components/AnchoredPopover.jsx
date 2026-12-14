import styles from "./AnchoredPopover.module.css";

/**
 * Tetikleyici butonun ekran konumuna sabitlenmiş (position: fixed) kutu.
 * Modal gövdesinin overflow'u popover'ı kırpmasın diye kullanılır; içindeki
 * popover kendi `top: 100%; right: 0` konumlamasını bu kutuya göre yapar.
 *
 * Kullanım: const rect = e.currentTarget.getBoundingClientRect(); <AnchoredPopover rect={rect}>…
 * Aşağıda yer kalmazsa (estimatedHeight) popover butonun üstünde açılır.
 * zIndex: sayfadaki yapışkan çubukların üstünde kalması gerekirse (opsiyonel).
 */
export default function AnchoredPopover({ rect, estimatedHeight = 460, zIndex, children }) {
  if (!rect) return null;
  const { top, left, width, height } = rect;
  // Aşağıda yer yoksa ve yukarıda varsa popover'ı yukarı aç
  const openUp = top + height + estimatedHeight > window.innerHeight && top > estimatedHeight;
  return (
    <div className={`${styles.anchor} ${openUp ? styles.anchorUp : ""}`} style={{ top, left, width, height, zIndex }}>
      {children}
    </div>
  );
}
