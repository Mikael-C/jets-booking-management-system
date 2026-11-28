"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { api, type BellItem } from "@/lib/api";

/**
 * The bell (build pack §10): the last 30 events for this person, newest first, each linking to its record,
 * with "Mark all read". Refreshes every minute while the tab is visible.
 */
export default function NotificationBell({ theme = "light" }: { theme?: "light" | "dark" }) {
  const router = useRouter();
  const [items, setItems] = useState<BellItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.notifications.list();
      setItems(Array.isArray(res?.notifications) ? res.notifications : []);
      setUnread(Number(res?.unreadCount) || 0);
    } catch {
      // keep what we have; the next refresh tries again
    }
  }, []);

  useEffect(() => {
    load();
    const tick = () => {
      if (document.visibilityState === "visible") load();
    };
    const t = setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const openItem = async (n: BellItem) => {
    setOpen(false);
    if (!n.read) {
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread((u) => Math.max(0, u - 1));
      api.notifications.markRead(n.id).catch(() => undefined);
    }
    if (n.link) router.push(n.link);
  };

  const markAll = async () => {
    setItems((list) => list.map((x) => ({ ...x, read: true })));
    setUnread(0);
    await api.notifications.markAllRead().catch(() => undefined);
  };

  const dark = theme === "dark";
  const when = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    const mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return "now";
    if (mins < 60) return `${mins} m`;
    if (mins < 24 * 60) return `${Math.round(mins / 60)} h`;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) load();
        }}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        className={`relative p-2 rounded-lg transition-colors ${
          dark ? "text-[#C7D0DC] hover:text-white hover:bg-white/5" : "bg-white border border-slate-200 text-slate-600 hover:text-slate-900"
        }`}
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E59700] text-[#0B1320] text-[12px] font-bold leading-[18px] text-center">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`absolute right-0 mt-2 w-[360px] max-w-[90vw] rounded-xl shadow-2xl z-50 overflow-hidden border ${
            dark ? "bg-[#111A27] border-[#1E2A3B] text-white" : "bg-white border-slate-200 text-slate-900"
          }`}
        >
          <div className={`px-4 py-3 flex items-center justify-between border-b ${dark ? "border-white/10" : "border-slate-100"}`}>
            <span className="text-[13px] font-bold">Notifications</span>
            {unread > 0 && (
              <button type="button" onClick={markAll} className={`text-[12px] font-semibold hover:underline ${dark ? "text-[#C9A24A]" : "text-blue-600"}`}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {items.length === 0 && <div className={`p-6 text-center text-[13px] ${dark ? "text-[#93A1B5]" : "text-slate-400"}`}>Nothing new.</div>}
            {items.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => openItem(n)}
                className={`w-full text-left px-4 py-3 flex gap-3 border-b last:border-b-0 transition-colors ${
                  dark ? "border-white/[0.06] hover:bg-white/[0.04]" : "border-slate-100 hover:bg-slate-50"
                }`}
              >
                <span
                  className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                    n.read ? "bg-transparent" : n.priority === "urgent" ? "bg-rose-500" : "bg-[#E59700]"
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-start justify-between gap-2">
                    <span className={`text-[13px] leading-snug ${n.read ? (dark ? "text-[#A8B3C2]" : "text-slate-600") : "font-semibold"}`}>{n.title}</span>
                    <span className={`text-[12px] shrink-0 ${dark ? "text-[#93A1B5]" : "text-slate-400"}`}>{when(n.createdAt)}</span>
                  </span>
                  {n.message && n.message !== n.title && (
                    <span className={`block text-[12px] mt-0.5 line-clamp-2 ${dark ? "text-[#93A1B5]" : "text-slate-500"}`}>{n.message}</span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
