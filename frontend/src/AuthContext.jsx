import { createContext, useContext, useState, useCallback, useEffect } from "react";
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
  border: "1px solid rgba(239, 68, 68, 0.25)",
  background: "var(--bg-card)",
  backdropFilter: "blur(16px)",
  WebkitBackdropFilter: "blur(16px)",
  boxShadow: "0 12px 40px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(239, 68, 68, 0.08)",
  color: "var(--text-primary)",
  fontSize: "13px",
  fontWeight: 500,
  letterSpacing: "0.2px",
  whiteSpace: "nowrap",
  pointerEvents: "auto",
  transition: "opacity 0.35s cubic-bezier(0.4, 0, 0.2, 1), transform 0.35s cubic-bezier(0.4, 0, 0.2, 1)",
};

const toastIconStyle = {
  flexShrink: 0,
  color: "#ef4444",
};

function AuthToast({ visible, exiting }) {
  return (
    <div style={toastContainerStyle}>
      <div
        style={{
          ...toastBaseStyle,
          opacity: visible && !exiting ? 1 : 0,
          transform: visible && !exiting ? "translateY(0)" : "translateY(-12px)",
        }}
        role="alert"
      >
        <svg
          style={toastIconStyle}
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
        Bu işlem için giriş yapmanız gerekiyor
      </div>
    </div>
  );
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => {
    return localStorage.getItem("admin_token") || null;
  });
  const [toastVisible, setToastVisible] = useState(false);
  const [toastExiting, setToastExiting] = useState(false);

  const isAuthenticated = !!token;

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
    localStorage.setItem("admin_token", data.token);
    setToken(data.token);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("admin_token");
    setToken(null);
  }, []);

  // Listen for auth-unauthorized events from apiFetch
  useEffect(() => {
    let dismissTimer;
    let exitTimer;

    const handleUnauthorized = () => {
      // Reset any pending timers (debounce rapid 401s)
      clearTimeout(dismissTimer);
      clearTimeout(exitTimer);

      setToastExiting(false);
      setToastVisible(true);

      // Start exit animation after 3.5s
      dismissTimer = setTimeout(() => {
        setToastExiting(true);
        // Remove from DOM after animation completes
        exitTimer = setTimeout(() => {
          setToastVisible(false);
          setToastExiting(false);
        }, 400);
      }, 3500);
    };

    window.addEventListener("auth-unauthorized", handleUnauthorized);
    return () => {
      window.removeEventListener("auth-unauthorized", handleUnauthorized);
      clearTimeout(dismissTimer);
      clearTimeout(exitTimer);
    };
  }, []);

  return (
    <AuthContext.Provider value={{ token, isAuthenticated, login, logout }}>
      {children}
      {toastVisible && (
        <AuthToast visible={toastVisible} exiting={toastExiting} />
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

