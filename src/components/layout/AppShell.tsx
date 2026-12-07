"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { preloadAirportDirectory } from "@/lib/airportDirectory";
import LoginScreen from "@/components/auth/LoginScreen";
import FirstPasswordScreen from "@/components/auth/FirstPasswordScreen";
import Sidebar from "@/components/layout/Sidebar";
import GlobalSearch from "@/components/layout/GlobalSearch";
import NotificationBell from "@/components/layout/NotificationBell";
import ChannelBar from "@/components/layout/ChannelBar";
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
  /** Breadcrumb above the page (prototype: "Home / Curators / Marcus Vance"). Pages may also set it with useCrumb. */
  crumb?: React.ReactNode;
}

// Default breadcrumb per menu item (prototype top bar)
const CRUMB: Record<string, [string, string][]> = {
  overview: [],
  curators: [["Curators", "/curators"]],
  curator_tiers: [["Curators", "/curators"], ["Tier rules", "/curators/tiers"]],
  direct: [["Direct clients", "/direct"]],
  agent_requests: [["Requests", "/requests"]],
  quotes: [["Quotes", "/quotes"]],
  bookings: [["Bookings", "/bookings"]],
  payments: [["Payments", "/payments"]],
  flight_watch: [["Flight watch", "/flight-watch"]],
  inbox: [["Inbox", "/inbox"]],
  messages: [["Inbox", "/inbox"]],
  documents: [["Documents", "/documents"]],
  library: [["Library", "/library"]],
  manuals_policies: [["Library", "/library"]],
  accounts: [["Accounts", "/accounts"]],
  contacts: [["Contacts", "/contacts"]],
  operators: [["Operators", "/operators"]],
  aircraft_types: [["Aircraft", "/aircraft-types"]],
  fleet: [["Aircraft", "/aircraft-types"]],
  airports: [["Airports and FBOs", "/airports"]],
  fbos: [["Airports and FBOs", "/airports"]],
  settings: [["Settings", "/settings"]],
  activities: [["Settings", "/settings"], ["Activity log", "/activities"]],
  profile: [["Profile", "/profile"]]
};

const CrumbCtx = createContext<(c: React.ReactNode | null) => void>(() => undefined);
/** Set the breadcrumb from a page: useCrumb(<>Home / <a>Curators</a> / Marcus Vance</>, [name]) */
export function useCrumb(node: React.ReactNode | null, deps: React.DependencyList = []) {
  const set = useContext(CrumbCtx);
  useEffect(() => {
    set(node);
    return () => set(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
/** "Home / A / B" with links, as the prototype prints it */
export function Crumb({ parts }: { parts: (string | [string, string])[] }) {
  return (
    <>
      <Link href="/">Home</Link>
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          {" / "}
          {Array.isArray(p) ? <Link href={p[1]}>{p[0]}</Link> : p}
        </React.Fragment>
      ))}
    </>
  );
}

export default function AppShell({ children, navKey, crumb }: AppShellProps) {
  const { isAuthenticated, sessionChecked, currentUser, setActiveNav, role, activeNav, isDocumentModalOpen, activeBooking } = useAviation();
  // Documents open in the page on the desk, not as a pop-up (P2-10); the page underneath keeps its state
  const docInPage = Boolean(isDocumentModalOpen && activeBooking);
  const { closeDocument } = useAviation();
  const shellPath = usePathname();
  // Going to another page closes the document shown in the page
  const lastPathRef = React.useRef(shellPath);
  useEffect(() => {
    if (lastPathRef.current !== shellPath) {
      lastPathRef.current = shellPath;
      if (isDocumentModalOpen) closeDocument();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shellPath]);
  useEffect(() => {
    if (docInPage && typeof window !== "undefined") window.scrollTo({ top: 0 });
  }, [docInPage]);
  const router = useRouter();
  const [pageCrumb, setPageCrumb] = useState<React.ReactNode | null>(null);
  const [chanCrumb, setChanCrumb] = useState<React.ReactNode | null>(null);

  useEffect(() => {
    if (navKey) {
      setActiveNav(navKey);
    }
  }, [navKey, setActiveNav]);

  // The full airport directory (OurAirports + FBOs) loads in the background once signed in
  useEffect(() => {
    if (isAuthenticated) preloadAirportDirectory();
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && role === "agent") {
      router.replace("/agent/overview");
    }
  }, [isAuthenticated, role, router]);

  if (!isAuthenticated) {
    // A saved sign-in is being checked: show nothing rather than flashing the login page
    if (!sessionChecked) return <div className="min-h-screen" style={{ background: "#f6f7f9" }} aria-busy="true" />;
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

  const defaultCrumb = navKey && CRUMB[navKey] ? <Crumb parts={CRUMB[navKey]} /> : <Crumb parts={[]} />;

  // Prototype desk shell: dark side menu, top bar (breadcrumb · search · bell), page below
  return (
    <CrumbCtx.Provider value={setPageCrumb}>
    <div className="ds">
      <div className="app">
        <Sidebar />
        <main className="ob-main">
          <div className="top">
            <div className="crumb">{chanCrumb ?? pageCrumb ?? crumb ?? defaultCrumb}</div>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <GlobalSearch />
              <NotificationBell />
            </div>
          </div>
          <ChannelBar onCrumb={setChanCrumb} />
          {docInPage && <DocumentViewerModal inline />}
          <div style={{ display: docInPage ? "none" : "contents" }}>{children}</div>
        </main>
      </div>

      {/* Global Modals & Drawers */}
      <BookingDetailDrawer />
      <ChecklistDrawer />
      <NewQuoteModal />
      <TokenSubscriptionModal />
    </div>
    </CrumbCtx.Provider>
  );
}
