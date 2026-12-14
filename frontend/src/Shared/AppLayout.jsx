import { useState } from "react";
import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";
import MobileHeader from "./MobileHeader";
import MobileBottomBar from "./MobileBottomBar";
import styles from "./AppLayout.module.css";

export default function AppLayout() {
  // Menü ilk açılışta açık; bir sayfaya tıklanınca daralır (geniş sayfalar: Etkinlik Hazırlık, My Listings)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div className={styles.layoutContainer}>
      {/* Mobile Top Header (Fixed at top: 56px) */}
      <MobileHeader />

      {/* Desktop Fixed Left Sidebar */}
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed((c) => !c)}
        onNavigate={() => setSidebarCollapsed(true)}
      />

      {/* Scrollable Main Area (with responsive padding for mobile top/bottom bars) */}
      <main className={styles.mainArea}>
        <Outlet />
      </main>

      {/* Mobile Bottom Navigation & Action Bar (Fixed at bottom: 64px) */}
      <MobileBottomBar />
    </div>
  );
}
