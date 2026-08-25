import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";

export default function AppLayout() {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-app)] text-[var(--text-app)]">
      {/* Fixed Left Sidebar */}
      <Sidebar />

      {/* Scrollable Right Main Area */}
      <main className="flex-1 h-screen overflow-y-auto overflow-x-hidden min-w-0 flex flex-col items-center">
        <Outlet />
      </main>
    </div>
  );
}
