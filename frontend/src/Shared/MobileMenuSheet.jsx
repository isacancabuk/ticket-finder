import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import CrmIcon from "../assets/CrmIcon.svg";
import PrimaryMenuLogo from "../assets/PrimaryMenuLogo.png";
import SecondaryMenuLogo from "../assets/SecondaryMenuLogo.png";
import PricingMenuLogo from "../assets/PricingMenuLogo.svg";
import EventPrepMenuLogo from "../assets/EventPrepMenuLogo.svg";
import styles from "./MobileMenuSheet.module.css";

import { useAuth } from "../AuthContext";
const MENU_ITEMS = [
  { id:"crm", path:"/crm", title:"Broker CRM", subtitle:"Satışlar, talepler ve teklifler", icon:CrmIcon, themeColor:"#0369a1" },
  {
    id: "primary",
    path: "/",
    title: "Primary",
    subtitle: "Birincil Pazar Takip",
    icon: PrimaryMenuLogo,
    themeColor: "#2563eb",
  },
  {
    id: "secondary",
    path: "/secondary",
    title: "Secondary",
    subtitle: "İkincil Pazar Takip & Arama",
    icon: SecondaryMenuLogo,
    themeColor: "#65a30d",
  },
  {
    id: "pricing",
    path: "/pricing",
    title: "İlan Fiyatlandırma",
    subtitle: "İlan Fiyat & Arbitraj Takip",
    icon: PricingMenuLogo,
    themeColor: "#d97706",
  },
  {
    id: "event-prep",
    path: "/event-prep",
    title: "Etkinlik Hazırlık",
    subtitle: "Mekan Blokları & İlan Şablonları",
    icon: EventPrepMenuLogo,
    themeColor: "#7c3aed",
  },
];

export default function MobileMenuSheet({ isOpen, onClose }) {
  const location = useLocation();
  const navigate = useNavigate();

  const { isAuthenticated } = useAuth();
  const activeId = location.pathname.startsWith("/crm") ? "crm" : location.pathname.startsWith("/secondary")
    ? "secondary"
    : location.pathname.startsWith("/pricing")
      ? "pricing"
      : location.pathname.startsWith("/event-prep")
        ? "event-prep"
        : "primary";

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSelect = (path) => {
    navigate(path);
    onClose();
  };

  return (
    <div className={styles.backdrop} onClick={onClose} role="dialog" aria-modal="true">
      <div className={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <div className={styles.handleBar} />

        <div className={styles.sheetHeader}>
          <div className={styles.titleWrapper}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect width="7" height="7" x="3" y="3" rx="1" />
              <rect width="7" height="7" x="14" y="3" rx="1" />
              <rect width="7" height="7" x="14" y="14" rx="1" />
              <rect width="7" height="7" x="3" y="14" rx="1" />
            </svg>
            <span>BÖLÜM SEÇİMİ</span>
          </div>

          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Kapat"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.menuList}>
          {MENU_ITEMS.filter(x=>x.id!=="crm" || isAuthenticated).map((item) => {
            const isActive = activeId === item.id;
            return (
              <div
                key={item.id}
                className={`${styles.menuItem} ${isActive ? styles.menuItemActive : ""}`}
                onClick={() => handleSelect(item.path)}
                role="button"
                tabIndex={0}
                id={`mobile-menu-item-${item.id}`}
              >
                <div className={styles.itemLeft}>
                  <div className={styles.iconWrapper}>
                    <img src={item.icon} alt={item.title} className={styles.itemIcon} />
                  </div>
                  <div className={styles.itemInfo}>
                    <span className={styles.itemTitle}>{item.title}</span>
                    <span className={styles.itemSubtitle}>{item.subtitle}</span>
                  </div>
                </div>

                {isActive && (
                  <div className={styles.activeCheck}>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
