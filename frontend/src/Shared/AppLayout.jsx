import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";
import MobileHeader from "./MobileHeader";
import MobileBottomBar from "./MobileBottomBar";
import styles from "./AppLayout.module.css";

export default function AppLayout() {
  return (
    <div className={styles.layoutContainer}>
      {/* Mobile Top Header (Fixed at top: 56px) */}
      <MobileHeader />

      {/* Desktop Fixed Left Sidebar */}
      <Sidebar />

      {/* Scrollable Main Area (with responsive padding for mobile top/bottom bars) */}
      <main className={styles.mainArea}>
        <Outlet />
      </main>

      {/* Mobile Bottom Navigation & Action Bar (Fixed at bottom: 64px) */}
      <MobileBottomBar />
    </div>
  );
}
