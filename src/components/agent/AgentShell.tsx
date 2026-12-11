"use client";
import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { api } from "@/lib/api";
import LoginScreen from "@/components/auth/LoginScreen";
import FirstPasswordScreen from "@/components/auth/FirstPasswordScreen";
import DocumentViewerModal from "@/components/documents/DocumentViewerModal";
import TokenSubscriptionModal from "@/components/tokens/TokenSubscriptionModal";
import GlobalSearch from "@/components/layout/GlobalSearch";
import NotificationBell from "@/components/layout/NotificationBell";

// Curator portal header (build pack §9). Right side: Price estimate, tokens, bell, gold "New request", name.
const NAV = [
  { label: "Home", href: "/agent/overview", also: [] as string[] },
  { label: "Requests and quotes", href: "/agent/requests", also: ["/agent/quotes"] },
  { label: "Trips", href: "/agent/trips", also: [] as string[] },
  { label: "Clients", href: "/agent/clients", also: [] as string[] },
  { label: "Inbox", href: "/agent/messages", also: [] as string[] },
  { label: "Introductions", href: "/agent/introductions", also: [] as string[], founding: true },
  { label: "Earnings", href: "/agent/earnings", also: [] as string[] },
  { label: "Documents", href: "/agent/documents", also: [] as string[] }
];

export default function AgentShell({ children }: { children: React.ReactNode }) {
  const { currentUser, isAuthenticated, sessionChecked, logout } = useAviation();
  const pathname = usePathname() || "";
  const [showUserMenu, setShowUserMenu] = React.useState(false);
  const [me, setMe] = React.useState<{ name: string; tokens: number; unreadMessages: number; unreadRequests: number; unreadTrips: number; agreementSigned: boolean; tier?: string } | null>(null);

  // Top bar: name and token balance straight from the backend
  React.useEffect(() => {
    if (!isAuthenticated) return;
    let alive = true;
    const load = () =>
      api.curator
        .me()
        .then(
          (res) =>
            alive &&
            res?.data &&
            setMe({
              name: res.data.name,
              tokens: Number(res.data.tokens) || 0,
              unreadMessages: Number(res.data.unreadMessages) || 0,
              agreementSigned: res.data.agreementSigned !== false,
              unreadRequests: Number(res.data.unreadRequests) || 0,
              unreadTrips: Number(res.data.unreadTrips) || 0
            })
        )
        .catch(() => undefined);
    load();
    window.addEventListener("curator-tokens-changed", load);
    window.addEventListener("curator-messages-changed", load);
    // New desk messages show on Inbox without a page reload
    const poll = window.setInterval(load, 60000);
    return () => {
      alive = false;
      window.removeEventListener("curator-tokens-changed", load);
      window.removeEventListener("curator-messages-changed", load);
      window.clearInterval(poll);
    };
  }, [isAuthenticated]);

  // Moving to another page refreshes the counts (the page may just have read something)
  React.useEffect(() => {
    if (!isAuthenticated) return;
    const t = window.setTimeout(() => window.dispatchEvent(new Event("curator-messages-changed")), 900);
    return () => window.clearTimeout(t);
  }, [pathname, isAuthenticated]);

  if (!isAuthenticated) {
    if (!sessionChecked) return <div className="min-h-screen bg-white" aria-busy="true" />;
    return <LoginScreen />;
  }

  if (currentUser?.mustChangePassword) return <FirstPasswordScreen />;

  const isActive = (item: (typeof NAV)[number]) => {
    if (item.href === "/agent/requests") {
      return (
        pathname === "/agent/requests" ||
        (pathname.startsWith("/agent/requests/") && !pathname.startsWith("/agent/requests/new")) ||
        item.also.some((p) => pathname.startsWith(p))
      );
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`) || item.also.some((p) => pathname.startsWith(p));
  };
  const name = me?.name || currentUser?.name || "";
  const badge = (item: (typeof NAV)[number]) => {
    const n =
      item.href === "/agent/messages" ? me?.unreadMessages || 0 : item.href === "/agent/requests" ? me?.unreadRequests || 0 : item.href === "/agent/trips" ? me?.unreadTrips || 0 : 0;
    return n > 0 ? <span className="b">{n}</span> : null;
  };

  return (
    <div className="ds cp">
      <header className="cph">
        <Link href="/agent/overview" className="lg" style={{ borderBottom: "none", padding: 0, color: "var(--ink)" }}>
          <i />
          ORBELO{" "}
          <span className="pill gr" style={{ letterSpacing: 0, fontWeight: 500 }}>
            Curator
          </span>
        </Link>
        <nav className="cp-nav">
          {NAV.filter((item) => !(item as any).founding || String(me?.tier || "").toLowerCase() === "founding").map((item) => (
            <Link key={item.href} href={item.href} className={isActive(item) ? "on" : ""}>
              {item.label}
              {badge(item)}
            </Link>
          ))}
        </nav>
        <div className="cp-right">
          <div className="cp-search">
            <GlobalSearch />
          </div>
          <Link href="/agent/tokens" className="s" style={{ borderBottom: "none", padding: 0 }}>
            Tokens <b>{me ? me.tokens : "–"}</b>
          </Link>
          <NotificationBell theme="dark" />
          <Link
            href="/agent/estimate"
            className="link cp-est"
            style={{ borderBottom: "none", padding: 0 }}
            onClick={(e) => {
              // On New request the estimate opens beside the form, so the request being written is kept
              if (pathname === "/agent/requests/new" && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                e.preventDefault();
                window.dispatchEvent(new Event("curator-open-estimate"));
              }
            }}
          >
            Price estimate
          </Link>
          <Link href="/agent/requests/new" className="btn g" style={{ borderBottom: "none" }}>
            New request
          </Link>
          <div style={{ position: "relative" }}>
            <button type="button" className="s cp-me" title={name} onClick={() => setShowUserMenu(!showUserMenu)} style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }}>
              <span className="cp-full">{name}</span>
              <span className="cp-first">{String(name || "").split(" ")[0]}</span>
            </button>
            {showUserMenu && (
              <div className="card" style={{ position: "absolute", right: 0, top: 28, width: 230, zIndex: 50, padding: 0, marginBottom: 0 }}>
                <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                  <div style={{ fontWeight: 600 }}>{name}</div>
                  <div className="mu">{currentUser?.email}</div>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  style={{ width: "100%", textAlign: "left", border: 0, borderRadius: 0, color: "#a33" }}
                  onClick={() => {
                    setShowUserMenu(false);
                    if (logout) logout();
                  }}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="wrap curator-light">
        {/* Practice account until the Curator agreement is signed (build pack §9, §7 F14) */}
        {me && !me.agreementSigned && (
          <div className="banner">
            <b>Practice account.</b> You can explore with sample data. Real requests open once your Curator agreement is signed.{" "}
            <Link href="/agent/documents" className="link">
              Read and sign the agreement
            </Link>
          </div>
        )}
        {children}
      </div>

      <div className="curator-keep">
        <DocumentViewerModal />
      </div>
      <TokenSubscriptionModal />
    </div>
  );
}
