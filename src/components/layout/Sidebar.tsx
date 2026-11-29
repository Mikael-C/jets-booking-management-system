"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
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

  // A request, quote or trip opened inside a Curator channel keeps Curators highlighted (prototype)
  const inChannel = activeNav === "curators" && /^\/(requests|quotes|trips|bookings)\//.test(pathname);
  const isActive = (it: NavItem) => {
    if (inChannel) return it.key === "curators";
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

  const ROLE: Record<string, string> = { super_admin: "Super admin", admin: "Account manager", operations: "Operations", finance: "Finance" };

  // Prototype side menu (nav.side): logo, groups WORK / RECORDS / ADMIN, gold badges (red when overdue), name block
  return (
    <nav className="side">
      <div className="logo">
        <i />
        <span>Orbelo</span>
      </div>
      {sections.map((sec, i) => (
        <React.Fragment key={sec.title || i}>
          {sec.title && <div className="grp">{sec.title}</div>}
          {sec.items.map((it) => {
            const active = isActive(it);
            return (
              <a
                key={it.key}
                href={it.route}
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo(it.key, it.route);
                }}
                className={active ? "on" : ""}
                aria-current={active ? "page" : undefined}
              >
                {it.label}
                {it.badge ? <span className={`b ${it.red || it.key === "quotes" ? "red" : ""}`}>{it.badge > 99 ? "99+" : it.badge}</span> : null}
              </a>
            );
          })}
        </React.Fragment>
      ))}
      {currentUser && (
        <div className="me">
          <b>{currentUser.name || currentUser.email}</b>
          {ROLE[currentUser.role as string] || currentUser.role} ·{" "}
          <span className="link" style={{ color: "#9aa4ae" }} onClick={() => navigateTo("profile", "/profile")}>
            Profile
          </span>{" "}
          ·{" "}
          <span style={{ cursor: "pointer" }} onClick={logout}>
            Sign out
          </span>
        </div>
      )}
    </nav>
  );
}
