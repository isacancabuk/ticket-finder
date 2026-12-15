import { useState } from "react";
import { useLocation } from "react-router-dom";
import MobileMenuSheet from "./MobileMenuSheet";
import CrmIcon from "../assets/CrmIcon.svg";
import PrimaryMenuLogo from "../assets/PrimaryMenuLogo.png";
import SecondaryMenuLogo from "../assets/SecondaryMenuLogo.png";
import PricingMenuLogo from "../assets/PricingMenuLogo.svg";
import EventPrepMenuLogo from "../assets/EventPrepMenuLogo.svg";
import styles from "./MobileBottomBar.module.css";

export default function MobileBottomBar() {
  const location = useLocation();
  const [menuSheetOpen, setMenuSheetOpen] = useState(false);

  const isSecondary = location.pathname.startsWith("/secondary");
  const isPricing = location.pathname.startsWith("/pricing");
  const isEventPrep = location.pathname.startsWith("/event-prep");
  const isCrm = location.pathname.startsWith("/crm");
  const currentTitle = isCrm ? "Broker CRM" : isEventPrep ? "Etkinlik Hazırlık" : isPricing ? "İlan Fiyatlandırma" : isSecondary ? "Secondary" : "Primary";
  const currentLogo = isCrm ? CrmIcon : isEventPrep ? EventPrepMenuLogo : isPricing ? PricingMenuLogo : isSecondary ? SecondaryMenuLogo : PrimaryMenuLogo;
  const actionLabel = isEventPrep ? "Yeni Şablon" : isPricing ? "Yeni İlan" : "Sorgu Başlat";

  const handleStartQueryClick = () => {
    // Dispatch event to open the corresponding query input panel and scroll to it
    window.dispatchEvent(new CustomEvent("open-create-panel"));
  };

  return (
    <>
      <div className={styles.bottomBar} role="navigation" aria-label="Mobil Alt Navigasyon">
        {/* Left: Section Menu Switcher */}
        <button
          type="button"
          className={styles.menuTriggerBtn}
          onClick={() => setMenuSheetOpen(true)}
          aria-label="Bölüm Menüsünü Aç"
          id="mobile-bottom-menu-btn"
        >
          <div className={styles.menuLeftGroup}>
            <img src={currentLogo} alt={currentTitle} className={styles.menuIcon} />
            <span className={styles.menuTitle}>{currentTitle}</span>
          </div>

          <svg
            className={styles.chevronIcon}
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="18 15 12 9 6 15" />
          </svg>
        </button>

        {/* Right: Primary Action Button (Etkinlik Hazırlık'ta henüz oluşturma akışı yok) */}
        {!isCrm && !isEventPrep && (
        <button
          type="button"
          className={styles.actionBtn}
          onClick={handleStartQueryClick}
          aria-label={actionLabel}
          id="mobile-bottom-action-btn"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>{actionLabel}</span>
        </button>
        )}
      </div>

      {/* Menu Options Bottom Sheet */}
      <MobileMenuSheet
        isOpen={menuSheetOpen}
        onClose={() => setMenuSheetOpen(false)}
      />
    </>
  );
}
