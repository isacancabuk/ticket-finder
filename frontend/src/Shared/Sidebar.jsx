import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTheme } from "../ThemeContext";
import { useAuth } from "../AuthContext";
import LogoLight from "../assets/LogoLight.png";
import LogoDark from "../assets/LogoDark.png";
import CrmIcon from "../assets/CrmIcon.svg";
import PrimaryMenuLogo from "../assets/PrimaryMenuLogo.png";
import SecondaryMenuLogo from "../assets/SecondaryMenuLogo.png";
import PricingMenuLogo from "../assets/PricingMenuLogo.svg";
import EventPrepMenuLogo from "../assets/EventPrepMenuLogo.svg";
import styles from "./Sidebar.module.css";

/**
 * Masaüstü sol menü. collapsed: sadece ikonlar (72px). Sayfa ilk açıldığında açık gelir;
 * bir sayfaya tıklanınca daralır (onNavigate), logonun yanındaki düğmeyle açılıp kapanır.
 */
export default function Sidebar({ collapsed = false, onToggle, onNavigate }) {
  const { theme, setTheme } = useTheme();
  const { isAuthenticated, user, login, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // Auth form states
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const isSecondary = location.pathname.startsWith("/secondary");
  const isPricing = location.pathname.startsWith("/pricing");
  const isEventPrep = location.pathname.startsWith("/event-prep");
  const isCrm = location.pathname.startsWith("/crm");
  const isPrimary = !isCrm && !isSecondary && !isPricing && !isEventPrep;

  const logoSrc = theme === "dark" ? LogoLight : LogoDark;

  const go = (path) => {
    navigate(path);
    onNavigate?.();
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) return;

    setLoading(true);
    setError("");

    try {
      await login(username.trim(), password.trim());
      setUsername("");
      setPassword("");
      setError("");
    } catch (err) {
      setError(err.message || "Giriş başarısız");
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside className={`${styles.sidebar} ${collapsed ? styles.collapsed : ""}`} aria-label="Sidebar Navigation">
      {/* ── 1. Top Logo ── */}
      <div className={styles.logoWrapper}>
        {!collapsed && (
          <img
            src={logoSrc}
            alt="Billet Finder"
            className={styles.logoImage}
            id="nav-brand-logo"
          />
        )}
        <button
          type="button"
          className={styles.collapseBtn}
          onClick={onToggle}
          title={collapsed ? "Menüyü aç" : "Menüyü daralt"}
          aria-label={collapsed ? "Menüyü aç" : "Menüyü daralt"}
          aria-expanded={!collapsed}
          id="nav-btn-collapse"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
            <path d={collapsed ? "m13 9 3 3-3 3" : "m16 15-3-3 3-3"} />
          </svg>
        </button>
      </div>

      {/* ── Divider 1 ── */}
      <div className={styles.divider} />

      {/* ── 2. Menu Navigation ── */}
      <nav className={styles.navSection}>
        <button
          type="button"
          onClick={() => go("/")}
          className={`${styles.navItem} ${isPrimary ? `${styles.navItemActive} ${styles.navItemPrimaryActive}` : ""}`}
          id="nav-btn-primary"
          title={collapsed ? "Primary" : undefined}
        >
          <div className={styles.navIconWrapper}>
            <img
              src={PrimaryMenuLogo}
              alt="Primary"
              className={styles.navIcon}
            />
          </div>
          <span className={styles.navLabel}>Primary</span>
        </button>

        <button
          type="button"
          onClick={() => go("/secondary")}
          className={`${styles.navItem} ${isSecondary ? `${styles.navItemActive} ${styles.navItemSecondaryActive}` : ""}`}
          id="nav-btn-secondary"
          title={collapsed ? "Secondary" : undefined}
        >
          <div className={styles.navIconWrapper}>
            <img
              src={SecondaryMenuLogo}
              alt="Secondary"
              className={styles.navIcon}
            />
          </div>
          <span className={styles.navLabel}>Secondary</span>
        </button>

        <button
          type="button"
          onClick={() => go("/pricing")}
          className={`${styles.navItem} ${isPricing ? `${styles.navItemActive} ${styles.navItemPricingActive}` : ""}`}
          id="nav-btn-pricing"
          title={collapsed ? "İlan Fiyatlandırma" : undefined}
        >
          <div className={styles.navIconWrapper}>
            <img
              src={PricingMenuLogo}
              alt="İlan Fiyatlandırma"
              className={styles.navIcon}
            />
          </div>
          <span className={styles.navLabel}>İlan Fiyatlandırma</span>
        </button>

        <button
          type="button"
          onClick={() => go("/event-prep")}
          className={`${styles.navItem} ${isEventPrep ? `${styles.navItemActive} ${styles.navItemEventPrepActive}` : ""}`}
          id="nav-btn-event-prep"
          title={collapsed ? "Etkinlik Hazırlık" : undefined}
        >
          <div className={styles.navIconWrapper}>
            <img
              src={EventPrepMenuLogo}
              alt="Etkinlik Hazırlık"
              className={styles.navIcon}
            />
          </div>
          <span className={styles.navLabel}>Etkinlik Hazırlık</span>
        </button>
        {isAuthenticated && (
          <button type="button" onClick={() => go("/crm")}
            className={styles.navItem + (isCrm ? " " + styles.navItemActive + " " + styles.navItemPrimaryActive : "")}
            aria-current={isCrm ? "page" : undefined} title="Broker CRM" id="nav-btn-crm">
            <div className={styles.navIconWrapper}><img className={styles.navIcon} alt="" src={CrmIcon}/></div>
            <span className={styles.navLabel}>Broker CRM</span>
          </button>
        )}
      </nav>

      {/* ── Spacer ── */}
      <div className={styles.spacer} />

      {/* ── Divider 2 ── */}
      <div className={styles.divider} />

      {/* ── 3. Auth / User Profile Section ── */}
      {/* ── 3. Auth / User Profile Section ── */}
      <div className={styles.authContainer}>
        {isAuthenticated ? (
          /* Logged In View (Sharp, Integrated, Edge-to-Edge) */
          <div className={styles.profileSection}>
            <div className={styles.profileInfo}>
              <div className={styles.avatarBadge}>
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
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="m9 12 2 2 4-4" strokeWidth="2.5" />
                </svg>
              </div>
              <div className={styles.profileDetails}>
                <div className={styles.profileName}>
                  <span>{user?.role === "broker" ? user.name : "Yönetici"}</span>
                  <span className={styles.statusDot} title="Aktif" />
                </div>
                <span className={styles.profileRole}>Aktif Oturum</span>
              </div>
            </div>

            <button
              onClick={logout}
              className={styles.logoutBtn}
              title="Çıkış Yap"
              aria-label="Çıkış Yap"
              id="nav-btn-logout"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </button>
          </div>
        ) : collapsed ? (
          <button type="button" className={styles.collapsedLoginBtn} onClick={onToggle} title="Giriş yap" aria-label="Giriş yap">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </button>
        ) : (
          /* Inline Login Form */
          <div className={styles.loginWrapper}>
            <div className={styles.authTitle}>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="12"
                height="12"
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
              <span>YÖNETİCİ GİRİŞİ</span>
            </div>

            <form onSubmit={handleLogin} className={styles.loginForm}>
              <input
                type="text"
                className={styles.inputField}
                placeholder="Kullanıcı adı"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                id="sidebar-user"
              />
              <input
                type="password"
                className={styles.inputField}
                placeholder="Şifre"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                id="sidebar-pass"
              />
              <button
                type="submit"
                className={styles.loginBtn}
                disabled={loading || !username.trim() || !password.trim()}
                id="sidebar-login-btn"
              >
                {loading ? "Giriş yapılıyor..." : "Giriş Yap"}
              </button>
              {error && <div className={styles.authError}>{error}</div>}
            </form>
          </div>
        )}
      </div>

      {/* ── Divider 3 ── */}
      <div className={styles.divider} />

      {/* ── 4. Theme Toggle (Light / Dark) ── */}
      <div className={styles.themeToggleWrapper} role="radiogroup" aria-label="Tema Seçimi">
        <button
          type="button"
          onClick={() => setTheme("light")}
          className={`${styles.themeOption} ${theme === "light" ? styles.themeOptionActive : ""}`}
          aria-checked={theme === "light"}
          role="radio"
          id="theme-opt-light"
          title={collapsed ? "Açık tema" : undefined}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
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
          <span>Açık</span>
        </button>

        <button
          type="button"
          onClick={() => setTheme("dark")}
          className={`${styles.themeOption} ${theme === "dark" ? styles.themeOptionActive : ""}`}
          aria-checked={theme === "dark"}
          role="radio"
          id="theme-opt-dark"
          title={collapsed ? "Koyu tema" : undefined}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
          </svg>
          <span>Koyu</span>
        </button>
      </div>
    </aside>
  );
}
