"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { LogOut } from "lucide-react";
import { api } from "@/lib/api";

type NavItem = { key: string; label: string; route: string; also?: string[]; keys?: string[]; badge?: number; red?: boolean };
type Badges = Record<string, { count: number; red: boolean }>;

/** Menu badges from the server (build pack §10), refreshed every minute while the tab is visible. */
function useBadges(pathname: string) {
  const [badges, setBadges] = useState<Badges>({});
  const last = React.useRef(0);
  const load = useCallback((force: unknown = true) => {
    // Page changes refresh at most every 15 seconds; timers and events always do
    if (force === false && Date.now() - last.current < 15000) return;
    last.current = Date.now();
    api
      .badges()
      .then((r) => r?.data && setBadges(r.data))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && load();
    const t = setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    // Reading a conversation or finishing a task elsewhere refreshes the counts
    window.addEventListener("orbelo-badges-changed", load);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("orbelo-badges-changed", load);
    };
  }, [load]);
  // Moving to another page refreshes too
  useEffect(() => {
    load(false);
  }, [pathname, load]);
  return badges;
}

export default function Sidebar() {
  const router = useRouter();
  const pathname = usePathname() || "";
  const { activeNav, setActiveNav, currentUser, logout } = useAviation();
  const badges = useBadges(pathname);
  const b = (k: string) => ({ badge: badges[k]?.count || 0, red: Boolean(badges[k]?.red) });

  // Desk menu (build pack §8): 17 items. Messages & Chat → Inbox; Activities → Settings;
  // Invoices, Flight briefs and Contracts → Documents.
  const sections: { title?: string; items: NavItem[] }[] = [
    {
      items: [
        { key: "overview", label: "Overview", route: "/", also: ["/overview"] },
        { key: "curators", label: "Curators", route: "/curators", keys: ["curator_tiers", "agents"], also: ["/settings/curators", "/agents"], ...b("curators") },
        { key: "direct", label: "Direct clients", route: "/direct", ...b("direct") }
      ]
    },
    {
      title: "WORK",
      items: [
        { key: "agent_requests", label: "Requests", route: "/requests", ...b("requests") },
        { key: "quotes", label: "Quotes", route: "/quotes", ...b("quotes") },
        { key: "bookings", label: "Bookings", route: "/bookings", also: ["/trips"] },
        { key: "payments", label: "Payments", route: "/payments", ...b("payments") },
        { key: "flight_watch", label: "Flight watch", route: "/flight-watch", also: ["/live-flight"] },
        { key: "inbox", label: "Inbox", route: "/inbox", keys: ["messages"], also: ["/messages"], ...b("inbox") }
      ]
    },
    {
      title: "RECORDS",
      items: [
        {
          key: "documents",
          label: "Documents",
          route: "/documents",
          keys: ["invoices", "flight_briefs", "contracts"],
          also: ["/invoices", "/flight-briefs", "/contracts"]
        },
        { key: "library", label: "Library", route: "/library", keys: ["manuals_policies"], also: ["/manuals-and-policies"] },
        { key: "accounts", label: "Accounts", route: "/accounts" },
        { key: "contacts", label: "Contacts", route: "/contacts" },
        { key: "operators", label: "Operators", route: "/operators" },
        { key: "aircraft_types", label: "Aircraft", route: "/aircraft-types", keys: ["fleet"] },
        { key: "airports", label: "Airports and FBOs", route: "/airports", keys: ["fbos"], also: ["/fbos"] }
      ]
    },
    {
      title: "ADMIN",
      items: [{ key: "settings", label: "Settings", route: "/settings", keys: ["activities"], also: ["/activities"] }]
    }
  ];

  const isActive = (it: NavItem) => {
    const routes = [it.route, ...(it.also || [])];
    const byPath =
      it.route === "/" ? pathname === "/" || pathname === "/overview" : routes.some((r) => pathname === r || pathname.startsWith(`${r}/`));
    if (byPath) return true;
    // Fall back to the page's nav key only when no menu item claims the address
    const claimed = sections.some((sec) => sec.items.some((x) => x.route !== "/" && [x.route, ...(x.also || [])].some((r) => pathname === r || pathname.startsWith(`${r}/`))));
    return !claimed && pathname !== "/" && (activeNav === it.key || (it.keys || []).includes(activeNav));
  };

  const navigateTo = (navKey: string, route: string) => {
    setActiveNav(navKey);
    router.push(route);
  };

  return (
    <aside className="w-56 bg-[#0B1320] text-white flex flex-col flex-shrink-0 h-screen sticky top-0 border-r border-[#151D2A] select-none z-30">
      {/* Brand Header */}
      <div className="px-5 py-6 flex items-center gap-2.5 flex-shrink-0">
        <div className="w-4 h-4 rounded-[4px] bg-[#E59700] flex-shrink-0" />
        <span className="font-bold text-white text-base tracking-tight font-sans">Orbelo</span>
      </div>

      {/* Nav List - Scrollable with invisible scrollbar */}
      <nav className="flex-1 overflow-y-auto px-3 space-y-5 text-[13px] font-sans no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden pb-4">
        {sections.map((sec, i) => (
          <div key={sec.title || i} className="space-y-0.5">
            {sec.title && <div className="px-3 pb-1 text-[12px] font-bold uppercase tracking-wider text-gray-500">{sec.title}</div>}
            {sec.items.map((it) => {
              const active = isActive(it);
              return (
                <button
                  key={it.key}
                  type="button"
                  onClick={() => navigateTo(it.key, it.route)}
                  aria-current={active ? "page" : undefined}
                  className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg transition-all ${
                    active ? "bg-[#1E293B] text-white font-medium" : "text-gray-400 hover:text-white hover:bg-[#141C2B]"
                  }`}
                >
                  <span>{it.label}</span>
                  {it.badge ? (
                    <span
                      className={`min-w-[20px] h-5 px-1.5 rounded-full text-[12px] font-bold leading-5 text-center ${
                        it.red ? "bg-rose-600 text-white" : "bg-[#E59700] text-[#0B1320]"
                      }`}
                    >
                      {it.badge > 99 ? "99+" : it.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* User Footer Card */}
      {currentUser && (
        <div className="p-3 border-t border-[#151D2A] flex items-center justify-between bg-[#0B1320] flex-shrink-0">
          <button
            onClick={() => navigateTo("profile", "/profile")}
            className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-85 transition-opacity"
          >
            <div className="w-7 h-7 rounded-full bg-[#E59700]/20 border border-[#E59700]/40 text-[#E59700] flex items-center justify-center font-bold text-xs flex-shrink-0">
              {(currentUser.name || currentUser.email || "?").charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-white truncate">
                {currentUser.name || currentUser.email}
              </div>
              <div className="text-[12px] text-gray-500 truncate">
                {currentUser.email}
              </div>
            </div>
          </button>
          <button
            onClick={logout}
            title="Sign out"
            className="text-gray-500 hover:text-white p-1 rounded transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </aside>
  );
}
