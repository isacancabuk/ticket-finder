import { useNavigate, useLocation } from "react-router-dom";
import styles from "./PageNavToggle.module.css";

export default function PageNavToggle() {
  const navigate = useNavigate();
  const location = useLocation();

  const isSecondary = location.pathname.startsWith("/secondary");

  const handleClick = () => {
    navigate(isSecondary ? "/" : "/secondary");
  };

  return (
    <button
      onClick={handleClick}
      className={`${styles.navToggleBtn} ${isSecondary ? styles.navToggleBtnSecondary : ""}`}
      aria-label={isSecondary ? "Primary sayfasına git" : "Secondary sayfasına git"}
      title={isSecondary ? "Primary" : "Secondary"}
    >
      {isSecondary ? (
        /* Primary icon — ticket/grid */
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="4" width="20" height="16" rx="2" />
          <path d="M2 10h20" />
          <path d="M12 4v16" />
        </svg>
      ) : (
        /* Secondary icon — exchange/arrows */
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16 3l4 4-4 4" />
          <path d="M20 7H4" />
          <path d="M8 21l-4-4 4-4" />
          <path d="M4 17h16" />
        </svg>
      )}
    </button>
  );
}
