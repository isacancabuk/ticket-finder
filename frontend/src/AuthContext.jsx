import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { apiFetch } from "./api";

const AuthContext = createContext();

// ── Inline toast styles ──
const toastContainerStyle = {
  position: "fixed",
  top: "20px",
  left: "50%",
  transform: "translateX(-50%)",
  zIndex: 9999,
  pointerEvents: "none",
};

const toastBaseStyle = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  padding: "12px 20px",
  borderRadius: "12px",
  background: "var(--bg-card)",
  backdropFilter: "blur(16px)",
  WebkitBackdropFilter: "blur(16px)",
  color: "var(--text-primary)",
  fontSize: "13px",
  fontWeight: 500,
  letterSpacing: "0.2px",
  whiteSpace: "nowrap",
  pointerEvents: "auto",
  transition: "opacity 0.35s cubic-bezier(0.4, 0, 0.2, 1), transform 0.35s cubic-bezier(0.4, 0, 0.2, 1)",
};

function AppToast({ visible, exiting, type = "unauthorized", message }) {
  const isSuccess = type === "success";

  const borderColor = isSuccess ? "rgba(16, 185, 129, 0.35)" : "rgba(239, 68, 68, 0.35)";
  const shadowGlow = isSuccess ? "rgba(16, 185, 129, 0.12)" : "rgba(239, 68, 68, 0.08)";
  const iconColor = isSuccess ? "#10b981" : "#ef4444";

  return (
    <div style={toastContainerStyle}>
      <div
        style={{
          ...toastBaseStyle,
          border: `1px solid ${borderColor}`,
          boxShadow: `0 12px 40px rgba(0, 0, 0, 0.18), 0 0 0 1px ${shadowGlow}`,
          opacity: visible && !exiting ? 1 : 0,
          transform: visible && !exiting ? "translateY(0)" : "translateY(-12px)",
        }}
        role="alert"
      >
        {isSuccess ? (
          <svg
            style={{ flexShrink: 0, color: iconColor }}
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
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
        ) : (
          <svg
            style={{ flexShrink: 0, color: iconColor }}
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
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        )}
        <span>{message || (isSuccess ? "Sorgu başarıyla başlatıldı" : "Bu işlem için giriş yapmanız gerekiyor")}</span>
      </div>
    </div>
  );
}

/** Giriş yapan kullanıcı: { role: "admin" | "broker", name } (ilan fiyatlandırma broker hesapları dahil) */
function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("auth_user") || "null");
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => {
    return localStorage.getItem("admin_token") || null;
  });
  // Rolü bilinmeyen eski kayıtlı token admin token'ıdır (broker hesapları ilan fiyatlandırmayla geldi)
  const [user, setUser] = useState(() => readStoredUser() || (localStorage.getItem("admin_token") ? { role: "admin", name: "admin" } : null));
  const [toastConfig, setToastConfig] = useState({
    visible: false,
    exiting: false,
    type: "unauthorized",
    message: "",
  });

  const dismissTimerRef = useRef(null);
  const exitTimerRef = useRef(null);

  // isAuthenticated: herhangi bir giriş (giriş / çıkış arayüzü); isAdmin: Primary / Secondary işlemleri yalnızca admin
  const isAuthenticated = !!token;
  const isAdmin = !!token && user?.role !== "broker";

  const triggerToast = useCallback((type, message) => {
    clearTimeout(dismissTimerRef.current);
    clearTimeout(exitTimerRef.current);

    setToastConfig({
      visible: true,
      exiting: false,
      type,
      message,
    });

    dismissTimerRef.current = setTimeout(() => {
      setToastConfig((prev) => ({ ...prev, exiting: true }));
      exitTimerRef.current = setTimeout(() => {
        setToastConfig((prev) => ({ ...prev, visible: false, exiting: false }));
      }, 400);
    }, 3500);
  }, []);

  const login = useCallback(async (username, password) => {
    const res = await apiFetch("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Giriş başarısız");
    }

    const data = await res.json();
    const nextUser = { role: data.role || "admin", name: data.name || "admin" };
    localStorage.setItem("admin_token", data.token);
    localStorage.setItem("auth_user", JSON.stringify(nextUser));
    setToken(data.token);
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("admin_token");
    localStorage.removeItem("auth_user");
    setToken(null);
    setUser(null);
  }, []);

  // Açılışta token'ın kime ait olduğunu doğrula (şifre / ADMIN_API_KEY değiştiyse eski token geçersiz)
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    apiFetch("/auth/me")
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) return logout();
        if (!res.ok) return;
        const me = await res.json();
        const nextUser = { role: me.role, name: me.name };
        localStorage.setItem("auth_user", JSON.stringify(nextUser));
        setUser(nextUser);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, logout]);

  // Listen for auth-unauthorized and toast-success events
  useEffect(() => {
    const handleUnauthorized = () => {
      triggerToast("unauthorized", "Bu işlem için giriş yapmanız gerekiyor");
    };

    const handleSuccess = (e) => {
      triggerToast("success", e.detail?.message || "Sorgu başarıyla başlatıldı");
    };

    window.addEventListener("auth-unauthorized", handleUnauthorized);
    window.addEventListener("toast-success", handleSuccess);

    return () => {
      window.removeEventListener("auth-unauthorized", handleUnauthorized);
      window.removeEventListener("toast-success", handleSuccess);
      clearTimeout(dismissTimerRef.current);
      clearTimeout(exitTimerRef.current);
    };
  }, [triggerToast]);

  return (
    <AuthContext.Provider value={{ token, user, isAuthenticated, isAdmin, login, logout, triggerToast }}>
      {children}
      {toastConfig.visible && (
        <AppToast
          visible={toastConfig.visible}
          exiting={toastConfig.exiting}
          type={toastConfig.type}
          message={toastConfig.message}
        />
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
