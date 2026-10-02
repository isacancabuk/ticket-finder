import PricingMenuLogo from "../assets/PricingMenuLogo.svg";
import styles from "./PricingHeader.module.css";

export default function PricingHeader({ onCreate, onEdit }) {
  return (
    <div className={styles.headerSection}>
      <div className={styles.headerPanel}>
        <div className={styles.titleGroup}>
          <img src={PricingMenuLogo} alt="İlan Fiyatlandırma" className={styles.logo} />
          <div className={styles.heading}>
            <span className={styles.title}>İlan Fiyatlandırma</span>
            <span className={styles.subtitle}>
              Etkinliği seçin, pazaryerlerinde eşleştirin, kategori bazında ilan fiyatlarınızı takip edin
            </span>
          </div>
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.editBtn} onClick={onEdit} id="pricing-edit-btn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            <span>İlan Düzenle</span>
          </button>
          <button type="button" className={styles.createBtn} onClick={onCreate} id="pricing-create-btn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>Yeni İlan</span>
          </button>
        </div>
      </div>
    </div>
  );
}
