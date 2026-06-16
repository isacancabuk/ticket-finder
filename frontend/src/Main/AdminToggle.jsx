import { useState, useRef, useEffect, useCallback } from "react";
import { useAuth } from "../AuthContext";
import styles from "./AdminToggle.module.css";

export default function AdminToggle() {
  const { isAuthenticated, login, logout } = useAuth();
  const [panelOpen, setPanelOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const panelRef = useRef(null);
  const btnRef = useRef(null);

  // Close panel on outside click
  const handleBackdropClick = useCallback(() => {
    setPanelOpen(false);
    setError("");
  }, []);

  // Close panel on Escape
  useEffect(() => {
    if (!panelOpen) return;

    const handleKey = (e) => {
      if (e.key === "Escape") {
        setPanelOpen(false);
        setError("");
      }
    };

    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [panelOpen]);

  const handleToggleClick = () => {
    if (isAuthenticated) {
      // Already logged in → log out
      logout();
      return;
    }

    // Not logged in → toggle the panel
    setPanelOpen((prev) => !prev);
    setError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) return;

    setLoading(true);
    setError("");

    try {
      await login(username.trim(), password.trim());
      // Success — close panel and clear form
      setPanelOpen(false);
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
    <>
      {/* Toggle Button */}
      <button
        ref={btnRef}
        onClick={handleToggleClick}
        className={`${styles.adminToggleBtn} ${isAuthenticated ? styles.adminToggleBtnActive : ""}`}
        aria-label={isAuthenticated ? "Çıkış Yap" : "Yönetici Girişi"}
        title={isAuthenticated ? "Çıkış Yap" : "Yönetici Girişi"}
        id="tg-act-sh"
      >
        {isAuthenticated && <span className={styles.activeDot} />}

        {/* Shield/user icon */}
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
          {isAuthenticated && (
            <path d="m9 12 2 2 4-4" strokeWidth="2.5" />
          )}
        </svg>
      </button>

      {/* Invisible backdrop for outside-click detection */}
      {panelOpen && !isAuthenticated && (
        <div
          className={styles.panelBackdrop}
          onClick={handleBackdropClick}
          aria-hidden="true"
        />
      )}

      {/* Login Panel */}
      <div
        ref={panelRef}
        className={`${styles.loginPanel} ${
          panelOpen && !isAuthenticated
            ? styles.loginPanelVisible
            : styles.loginPanelHidden
        }`}
        aria-hidden={!panelOpen || isAuthenticated}
      >
        <div className={styles.panelTitle}>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          Yönetici Girişi
        </div>

        {panelOpen && !isAuthenticated && (
          <form onSubmit={handleSubmit}>
            <div className={styles.inputGroup}>
              <input
                type="text"
                className={styles.input}
                placeholder="Kullanıcı adı"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                id="fld-act-user"
              />
              <input
                type="password"
                className={styles.input}
                placeholder="Şifre"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                id="fld-act-pass"
              />
            </div>

            <button
              type="submit"
              className={styles.submitBtn}
              disabled={loading || !username.trim() || !password.trim()}
              id="btn-act-sub"
            >
              {loading ? "Giriş yapılıyor..." : "Giriş Yap"}
            </button>
          </form>
        )}

        {error && <div className={styles.error}>{error}</div>}
      </div>
    </>
  );
}
