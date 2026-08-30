import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTheme } from "../ThemeContext";
import { useAuth } from "../AuthContext";
import MobileAuthSheet from "./MobileAuthSheet";
import LogoLight from "../assets/LogoLight.png";
import LogoDark from "../assets/LogoDark.png";
import styles from "./MobileHeader.module.css";

export default function MobileHeader() {
  const { theme, setTheme } = useTheme();
  const { isAuthenticated } = useAuth();
  const [authSheetOpen, setAuthSheetOpen] = useState(false);
  const navigate = useNavigate();

  const logoSrc = theme === "dark" ? LogoLight : LogoDark;

  const toggleTheme = () => {
    setTheme(theme === "dark" ? "light" : "dark");
  };

  return (
    <>
      <header className={styles.mobileHeader}>
        {/* Brand Logo on the Left */}
        <div className={styles.logoWrapper} onClick={() => navigate("/")} role="button" tabIndex={0}>
          <img src={logoSrc} alt="Billet Finder" className={styles.logoImage} id="mobile-nav-logo" />
        </div>

        {/* Right Action Icons (Theme toggle + Auth) */}
        <div className={styles.actionsWrapper}>
          {/* Theme Toggle Button */}
          <button
            type="button"
            className={styles.headerBtn}
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Açık Temaya Geç" : "Koyu Temaya Geç"}
            title={theme === "dark" ? "Açık Tema" : "Koyu Tema"}
            id="mobile-theme-toggle-btn"
          >
            {theme === "dark" ? (
              <svg
                className={styles.themeIcon}
                xmlns="http://www.w3.org/2000/svg"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2" />
                <path d="M12 20v2" />
                <path d="m4.93 4.93 1.41 1.41" />
                <path d="m17.66 17.66 1.41 1.41" />
                <path d="M2 12h2" />
                <path d="M20 12h2" />
                <path d="m6.34 17.66-1.41 1.41" />
                <path d="m19.07 4.93-1.41 1.41" />
              </svg>
            ) : (
              <svg
                className={styles.themeIcon}
                xmlns="http://www.w3.org/2000/svg"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
              </svg>
            )}
          </button>

          {/* Admin / Auth Button */}
          <button
            type="button"
            className={`${styles.headerBtn} ${isAuthenticated ? styles.authBtnActive : ""}`}
            onClick={() => setAuthSheetOpen(true)}
            aria-label={isAuthenticated ? "Yönetici Profili" : "Yönetici Girişi"}
            title={isAuthenticated ? "Yönetici Profili" : "Yönetici Girişi"}
            id="mobile-auth-toggle-btn"
          >
            {isAuthenticated ? (
              <>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="m9 12 2 2 4-4" strokeWidth="2.5" />
                </svg>
                <span className={styles.authPulseDot} />
              </>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            )}
          </button>
        </div>
      </header>

      {/* Auth Modal / Bottom Sheet */}
      <MobileAuthSheet isOpen={authSheetOpen} onClose={() => setAuthSheetOpen(false)} />
    </>
  );
}
