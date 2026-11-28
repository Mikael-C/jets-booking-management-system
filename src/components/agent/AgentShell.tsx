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
  { label: "Earnings", href: "/agent/earnings", also: [] as string[] },
  { label: "Documents", href: "/agent/documents", also: [] as string[] }
];

export default function AgentShell({ children }: { children: React.ReactNode }) {
  const { currentUser, isAuthenticated, sessionChecked, logout } = useAviation();
  const pathname = usePathname() || "";
  const [showUserMenu, setShowUserMenu] = React.useState(false);
  const [me, setMe] = React.useState<{ name: string; tokens: number; unreadMessages: number; unreadRequests: number; unreadTrips: number; agreementSigned: boolean } | null>(null);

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

  return (
    <div className="curator-light min-h-screen bg-[#0B121C] text-white">
      <nav className="bg-[#0B121C] border-b border-white/[0.07] px-6 lg:px-8 h-[72px] flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-8 min-w-0">
          <Link href="/agent/requests" className="flex items-center gap-3 shrink-0">
            <span className="w-8 h-8 rounded-full border-2 border-[#C9A24A]" />
            <span className="font-bold text-white text-[20px] tracking-tight">ORBELO</span>
            <span className="text-[12px] text-[#A8B3C2] border border-white/20 px-2 py-0.5 rounded-md tracking-wide">CURATOR</span>
          </Link>
          <div className="flex items-center gap-1 overflow-x-auto">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`px-3 h-[72px] flex items-center text-[16px] whitespace-nowrap border-b-2 transition-colors ${
                  isActive(item) ? "text-white border-[#C9A24A]" : "text-[#A8B3C2] border-transparent hover:text-white"
                }`}
              >
                {item.label}
                {(() => {
                  // One badge for unread desk messages, on Inbox (build pack §10)
                  const n = item.href === "/agent/messages" ? me?.unreadMessages || 0 : 0;
                  return n > 0 ? (
                    <span className="ml-2 bg-[#C9A24A] text-[#0B121C] text-[12px] font-bold rounded-full min-w-[20px] px-1.5 py-0.5 leading-none text-center">
                      {n}
                    </span>
                  ) : null;
                })()}
              </Link>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[15px] text-[#C7D0DC] shrink-0">
          {/* Search by reference: the Curator's own requests, quotes and trips (build pack §4) */}
          <div className="hidden md:block w-[240px] mr-3">
            <GlobalSearch />
          </div>
          <Link href="/agent/estimate" className="hover:text-white mr-2 whitespace-nowrap">
            Price estimate
          </Link>
          <NotificationBell theme="dark" />
          <Link href="/agent/tokens" className="hover:text-white ml-1">
            Tokens <span className="text-[#C9A24A] font-bold text-[17px]">{me ? me.tokens : "–"}</span>
          </Link>
          <Link
            href="/agent/requests/new"
            className="ml-3 bg-[#C9A24A] text-[#0B121C] text-[14px] font-bold px-4 py-2 rounded-lg hover:bg-[#D7B05A] whitespace-nowrap"
          >
            New request
          </Link>
          <span className="text-[#5F6E82] ml-2">·</span>
          <div className="relative">
            <button type="button" onClick={() => setShowUserMenu(!showUserMenu)} className="hover:text-white">
              {name}
            </button>
            {showUserMenu && (
              <div className="absolute right-0 mt-3 w-56 bg-[#111A27] border border-[#1E2A3B] rounded-xl shadow-2xl py-1.5 z-50">
                <div className="px-4 py-2.5 border-b border-white/10">
                  <p className="text-[13px] font-semibold text-white truncate m-0">{name}</p>
                  <p className="text-[12px] text-[#93A1B5] truncate m-0">{currentUser?.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    if (logout) logout();
                  }}
                  className="w-full text-left px-4 py-2.5 text-[13px] text-[#F08C8C] hover:bg-white/5"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>

      {/* Practice banner until the Curator agreement is signed (build pack §9, §7 F14) */}
      {me && !me.agreementSigned && (
        <div className="bg-[#C9A24A]/15 border-b border-[#C9A24A]/30 px-6 lg:px-8 py-2.5 text-[14px] text-[#E8D3A0] flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span>Practice account · everything works, but requests are not sent and no tokens are used until you sign the Curator agreement.</span>
          <Link href="/agent/documents" className="font-semibold text-[#C9A24A] underline underline-offset-4">
            Sign the Curator agreement
          </Link>
        </div>
      )}
      <main className="mx-auto max-w-[1240px] px-6 lg:px-8 py-10">{children}</main>

      <div className="curator-keep">
        <DocumentViewerModal />
      </div>
      <TokenSubscriptionModal />
    </div>
  );
}
