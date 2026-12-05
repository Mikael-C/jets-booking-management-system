"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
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
    // Anything read or acted on elsewhere in the app refreshes the count
    window.addEventListener("orbelo-notifications-changed", load);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("orbelo-notifications-changed", load);
    };
  }, [load]);

  // Opening a record (trip, request, quote, Curator…) reads the bell entries that point to it
  const pathname = usePathname() || "";
  useEffect(() => {
    const parts = pathname.split("/").filter(Boolean);
    if (parts.length < 2) return;
    const t = window.setTimeout(() => {
      api.notifications
        .readByPath(pathname)
        .then((r) => {
          if (r && r.updated) load();
        })
        .catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(t);
  }, [pathname, load]);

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

  const when = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };

  // Prototype bell (.bell) and drawer (.drawer): rows with a gold dot when unread, "Mark all read"
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        className="bell"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) load();
        }}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      >
        🔔{unread > 0 && <span className="b">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="drawer">
          <div className="row" style={{ border: 0 }}>
            <h2 style={{ margin: 0 }}>Notifications</h2>
            {unread > 0 && (
              <span className="link" onClick={markAll}>
                Mark all read
              </span>
            )}
          </div>
          {items.length === 0 && <div className="row s">Nothing new.</div>}
          {items.map((n) => (
            <div key={n.id} className="row" style={{ cursor: "pointer" }} onClick={() => openItem(n)}>
              <div>
                {!n.read && (
                  <>
                    <span className="dot" />{" "}
                  </>
                )}
                {n.title}
              </div>
              <span className="mu" style={{ whiteSpace: "nowrap" }}>
                {when(n.createdAt)}
              </span>
            </div>
          ))}
          <div className="mu" style={{ padding: "8px 0" }}>
            Only events for you{theme === "dark" ? "" : " and your Curators"}. Email copies are set in Profile.
          </div>
        </div>
      )}
    </div>
  );
}
