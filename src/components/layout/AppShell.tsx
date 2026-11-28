"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import LoginScreen from "@/components/auth/LoginScreen";
import FirstPasswordScreen from "@/components/auth/FirstPasswordScreen";
import Sidebar from "@/components/layout/Sidebar";
import GlobalSearch from "@/components/layout/GlobalSearch";
import NotificationBell from "@/components/layout/NotificationBell";
import DocumentViewerModal from "@/components/documents/DocumentViewerModal";
import ChecklistDrawer from "@/components/checklist/ChecklistDrawer";
import NewQuoteModal from "@/components/quotes/NewQuoteModal";
import BookingDetailDrawer from "@/components/bookings/BookingDetailDrawer";
import TokenSubscriptionModal from "@/components/tokens/TokenSubscriptionModal";
import AgentShell from "@/components/agent/AgentShell";
import AgentRequestsListView from "@/components/agent/AgentRequestsListView";

interface AppShellProps {
  children: React.ReactNode;
  navKey?: string;
}

export default function AppShell({ children, navKey }: AppShellProps) {
  const { isAuthenticated, sessionChecked, currentUser, setActiveNav, role, activeNav } = useAviation();
  const router = useRouter();

  useEffect(() => {
    if (navKey) {
      setActiveNav(navKey);
    }
  }, [navKey, setActiveNav]);

  useEffect(() => {
    if (isAuthenticated && role === "agent") {
      router.replace("/agent/requests");
    }
  }, [isAuthenticated, role, router]);

  if (!isAuthenticated) {
    // A saved sign-in is being checked: show nothing rather than flashing the login page
    if (!sessionChecked) return <div className="min-h-screen bg-[#F8F9FA]" aria-busy="true" />;
    return <LoginScreen />;
  }

  if (currentUser?.mustChangePassword) return <FirstPasswordScreen />;

  if (role === "agent") {
    return (
      <AgentShell>
        <AgentRequestsListView />
      </AgentShell>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-gray-900 flex font-sans antialiased">
      {/* Sidebar */}
      <Sidebar />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen overflow-x-clip bg-[#F8F9FA]">
        <main className="flex-1 p-6 sm:p-8 max-w-7xl w-full mx-auto">
          {/* Top bar: search by reference on every desk page (build pack §4) */}
          <div className="flex justify-end items-center gap-2 mb-4 -mt-2">
            <GlobalSearch />
            <NotificationBell />
          </div>
          {children}
        </main>
      </div>

      {/* Global Modals & Drawers */}
      <DocumentViewerModal />
      <BookingDetailDrawer />
      <ChecklistDrawer />
      <NewQuoteModal />
      <TokenSubscriptionModal />
    </div>
  );
}
