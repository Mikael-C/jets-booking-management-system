"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import { useAviation } from "@/lib/aviationContext";
import { extractFeToken } from "@/lib/idGenerator";

interface InboxMessage {
  id: string;
  from: string;
  role: string;
  fromCurator: boolean;
  text: string;
  at: string;
  read: boolean;
}
interface Thread {
  requestId: string;
  kind?: "request" | "trip" | "general";
  curator: string;
  curatorEmail: string;
  client: string;
  route: string;
  flightDate: string;
  status: string;
  unread: number;
  lastAt: string;
  lastText: string;
  lastFromCurator: boolean;
  messages: InboxMessage[];
}
interface CuratorRow {
  key: string;
  name: string;
  email: string;
  threads: Thread[];
  unread: number;
  lastAt: string;
  lastText: string;
  lastFromCurator: boolean;
}
interface ChatMessage extends InboxMessage {
  thread: Thread;
}

const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const stamp = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" });
};
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "C";
const isGeneral = (key: string) => /^GEN:/i.test(key);
const threadHref = (t: Thread) =>
  t.kind === "general" || isGeneral(t.requestId)
    ? null
    : t.kind === "trip"
      ? `/trips/${encodeURIComponent(t.requestId.replace(/^TRI-/i, ""))}`
      : `/requests/${encodeURIComponent(t.requestId)}`;
const tagOf = (t: Thread) => (t.kind === "general" || isGeneral(t.requestId) ? "General" : t.requestId);
const threadLabel = (t: Thread) => [tagOf(t), t.route, t.client].filter(Boolean).join(" · ");

/**
 * Messages with Curators: every Curator on the left; choosing one shows a single chat with everything said
 * between the desk and that Curator, each message tagged with the request or trip it belongs to.
 */
export default function CuratorInboxPanel({
  onUnread,
  onlyEmail,
  channelHref
}: {
  onUnread?: (n: number) => void;
  /** Show one Curator only (the channel's Messages tab): no list on the left. */
  onlyEmail?: string;
  /** Link to a Curator's channel, by email. */
  channelHref?: (email: string) => string | null;
}) {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  // A message keeps the tag it was written under (REQ, QUO, TRI) as history; the tag opens the live record of
  // that trip: the trip once booked, else the latest quote, else the request (P2-16)
  const { bookings } = useAviation();
  const liveHref = (t: Thread): string | null => {
    const base = threadHref(t);
    if (!base) return null;
    const token = extractFeToken(String(t.requestId || ""));
    if (!token) return base;
    const family = bookings.filter((b) => extractFeToken(b.tripId || b.tripNumber || b.quoteReference || b.id) === token && !(b as any).isDeleted);
    if (!family.length) return base;
    const booked = family.some((b) => b.isBooked || ["confirmed", "dispatched", "in_flight", "completed", "flown", "cancelled"].includes(String(b.status)));
    if (booked) return `/trips/${encodeURIComponent(token)}/itinerary`;
    const latest = [...family].filter((b) => !(b as any).isDraft).sort((a, b) => (b.quoteVersion || 1) - (a.quoteVersion || 1))[0];
    return latest ? `/quotes/${encodeURIComponent(latest.id)}` : base;
  };
  const [accounts, setAccounts] = useState<{ name: string; email: string; active: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [about, setAbout] = useState<string>("");
  // Picking a request or trip in the dropdown shows only its messages (and tags the reply); "" shows everything
  const [pinned, setPinned] = useState<string>("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [search, setSearch] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.curatorInbox.list();
      const list: Thread[] = res?.data?.threads || [];
      setThreads(list);
      setAccounts(Array.isArray(res?.data?.curators) ? res.data.curators : []);
      setError(null);
      onUnread?.(Number(res?.data?.unread) || 0);
    } catch (err: any) {
      setError(err?.message || "Curator messages could not be loaded.");
    }
  }, [onUnread]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  // One row per Curator: their conversations (requests and trips) and the latest message
  const curators = useMemo<CuratorRow[]>(() => {
    const map = new Map<string, CuratorRow>();
    const keyOf = (email: string, name: string) => (email || name || "curator").toLowerCase();
    accounts.forEach((a) => {
      const k = keyOf(a.email, a.name);
      map.set(k, { key: k, name: a.name, email: a.email, threads: [], unread: 0, lastAt: "", lastText: "", lastFromCurator: false });
    });
    (threads || []).forEach((t) => {
      const k = keyOf(t.curatorEmail, t.curator);
      const row = map.get(k) || { key: k, name: t.curator, email: t.curatorEmail, threads: [], unread: 0, lastAt: "", lastText: "", lastFromCurator: false };
      row.threads.push(t);
      row.unread += t.unread;
      if (!row.lastAt || new Date(t.lastAt).getTime() > new Date(row.lastAt).getTime()) {
        row.lastAt = t.lastAt;
        row.lastText = t.lastText;
        row.lastFromCurator = t.lastFromCurator;
      }
      if (!row.name) row.name = t.curator;
      map.set(k, row);
    });
    return Array.from(map.values()).sort(
      (a, b) => (b.lastAt ? new Date(b.lastAt).getTime() : 0) - (a.lastAt ? new Date(a.lastAt).getTime() : 0) || a.name.localeCompare(b.name)
    );
  }, [threads, accounts]);

  // Start on the Curator with the newest message (or the one Curator of a channel)
  useEffect(() => {
    if (onlyEmail) {
      const k = onlyEmail.toLowerCase();
      if (selected !== k) setSelected(k);
      return;
    }
    if (!selected && curators.length) setSelected(curators[0].key);
  }, [curators, selected, onlyEmail]);

  const current = useMemo(() => {
    const found = curators.find((c) => c.key === selected) || null;
    if (found || !onlyEmail) return found;
    // A Curator with no conversation yet still gets an (empty) chat in their channel
    return { key: onlyEmail.toLowerCase(), name: onlyEmail, email: onlyEmail, threads: [], unread: 0, lastAt: "", lastText: "", lastFromCurator: false };
  }, [curators, selected, onlyEmail]);

  const chat = useMemo<ChatMessage[]>(
    () =>
      (current?.threads || [])
        .filter((t) => !pinned || t.requestId === pinned || (isGeneral(pinned) && isGeneral(t.requestId)))
        .flatMap((t) => t.messages.map((m) => ({ ...m, thread: t })))
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()),
    [current, pinned]
  );
  // Another Curator: show everything again
  useEffect(() => {
    setPinned("");
  }, [selected, onlyEmail]);

  // The reply goes to the conversation of the latest message, unless the desk picks another one
  useEffect(() => {
    if (!current) return;
    const latest = [...current.threads].sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime())[0];
    const gen = `GEN:${(current.email || current.key).toLowerCase()}`;
    setAbout((cur) => (cur && (cur === gen || current.threads.some((t) => t.requestId === cur)) ? cur : latest?.requestId || gen));
  }, [current]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [chat.length, selected]);

  // Opening a Curator reads their messages
  useEffect(() => {
    if (!current || !current.unread) return;
    const unreadThreads = current.threads.filter((t) => t.unread > 0);
    Promise.all(unreadThreads.map((t) => api.curatorInbox.read(t.requestId).catch(() => undefined))).then(() => {
      const ids = new Set(unreadThreads.map((t) => t.requestId));
      setThreads((prev) =>
        (prev || []).map((t) => (ids.has(t.requestId) ? { ...t, unread: 0, messages: t.messages.map((m) => ({ ...m, read: true })) } : t))
      );
      window.dispatchEvent(new Event("orbelo-badges-changed"));
    });
  }, [current]);

  useEffect(() => {
    if (threads) onUnread?.(threads.reduce((n, t) => n + t.unread, 0));
  }, [threads, onUnread]);

  const send = async () => {
    if (!current || !about || !reply.trim() || sending) return;
    setSending(true);
    try {
      await api.curatorInbox.reply(about, reply.trim());
      setReply("");
      toast(`Message sent to ${current.name}${isGeneral(about) ? "" : ` on ${about}`}.`);
      await load();
    } catch (err: any) {
      toast(err?.message || "The message could not be sent.", "error");
    } finally {
      setSending(false);
    }
  };

  const q = search.trim().toLowerCase();
  const shown = curators.filter(
    (c) =>
      (filter === "all" || c.unread > 0) &&
      (!q || [c.name, c.email, ...c.threads.map((t) => `${t.requestId} ${t.client} ${t.route}`)].join(" ").toLowerCase().includes(q))
  );
  const totalUnread = curators.reduce((n, c) => n + c.unread, 0);

  if (error && !threads) {
    return (
      <div className="card">
        {error}{" "}
        <span className="link" onClick={load}>
          Try again
        </span>
      </div>
    );
  }
  if (!threads) return <p className="mu">Loading Curator messages…</p>;

  const thread = current ? (
    <>
      {!onlyEmail && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
          <h2>{current.name}</h2>
          {channelHref && current.email && channelHref(current.email) && (
            <Link className="link" href={channelHref(current.email) as string}>
              Open channel →
            </Link>
          )}
        </div>
      )}
      {pinned && (
        <div className="note" style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", marginBottom: 8 }}>
          <span>
            Showing only messages on <b>{isGeneral(pinned) ? "General" : pinned}</b>
          </span>
          <span className="link" onClick={() => setPinned("")}>
            Show everything
          </span>
        </div>
      )}
      <div style={{ maxHeight: onlyEmail ? 460 : 520, overflowY: "auto" }}>
        {chat.length === 0 && <p className="s">{pinned ? "No messages on this one yet. Write the first below." : "No messages yet."}</p>}
        {chat.map((m) => {
          const href = liveHref(m.thread);
          return (
            <div key={`${m.thread.requestId}-${m.id}`} className={`bub ${m.fromCurator ? "them" : "mine"}`}>
              {href ? (
                <Link className="tag" href={href} title={threadLabel(m.thread)} style={{ textDecoration: "none" }}>
                  {tagOf(m.thread)}
                </Link>
              ) : (
                <span className="tag">General</span>
              )}
              <span style={{ whiteSpace: "pre-wrap" }}>{m.text}</span>
              <div className="mu" style={{ marginTop: 3 }}>
                {m.fromCurator ? m.from || current.name : m.from || "Desk"} · {stamp(m.at)}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <select
          className="in"
          style={{ width: 200, flex: "none" }}
          value={about}
          onChange={(e) => {
            setAbout(e.target.value);
            setPinned(e.target.value);
          }}
          title="Shows only the messages on this request or trip, and tags your reply"
        >
          <option value={`GEN:${(current.email || current.key).toLowerCase()}`}>General</option>
          {[...current.threads]
            .filter((t) => !isGeneral(t.requestId))
            .sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime())
            .map((t) => (
              <option key={t.requestId} value={t.requestId}>
                {threadLabel(t)}
              </option>
            ))}
        </select>
        <input
          className="in"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && send()}
          placeholder={`Write a message${about && !isGeneral(about) ? ` · tagged ${about}` : ""}`}
        />
        <button type="button" className="btn p" onClick={send} disabled={sending || !reply.trim() || !about}>
          Send
        </button>
      </div>
    </>
  ) : (
    <p className="s">Choose a Curator to see your conversation.</p>
  );

  if (onlyEmail) return <div>{thread}</div>;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px minmax(0,1fr)", gap: 16 }}>
      <div className="card" style={{ padding: 6 }}>
        <div style={{ display: "flex", gap: 6, padding: "6px 6px 8px" }}>
          <input className="in" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" style={{ padding: "6px 10px" }} />
          <select className="in" style={{ width: "auto", padding: "6px 8px" }} value={filter} onChange={(e) => setFilter(e.target.value as "all" | "unread")}>
            <option value="all">All</option>
            <option value="unread">Unread {totalUnread || ""}</option>
          </select>
        </div>
        {shown.length === 0 && <p className="s" style={{ padding: 10 }}>{q ? "No Curator matches." : "No Curators yet."}</p>}
        {shown.map((c) => (
          <div
            key={c.key}
            className="row"
            style={{ padding: 10, cursor: "pointer", borderRadius: 8, background: selected === c.key ? "#eef1f4" : undefined, borderTop: 0 }}
            onClick={() => setSelected(c.key)}
          >
            <div className="av" style={{ width: 30, height: 30 }}>
              {initials(c.name)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: c.unread ? 600 : 400 }}>{c.name}</div>
              <div className="mu" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {c.lastText ? `${c.lastFromCurator ? "" : "You: "}${c.lastText}` : "No messages"}
              </div>
            </div>
            {c.unread > 0 && <span className="b">{c.unread}</span>}
          </div>
        ))}
      </div>
      <div className="card">{thread}</div>
    </div>
  );
}
