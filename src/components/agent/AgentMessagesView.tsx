"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api, type CuratorThreadMessage, type CuratorThreadTopic } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import Oid from "@/components/ui/Oid";
import { LoadState, PageTitle, cardCls, fieldCls } from "./curatorUi";

type Data = { messages: CuratorThreadMessage[]; unread: number; topics: CuratorThreadTopic[] };

const stamp = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
};
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" });
};

function Tag({ tag, href }: { tag: string; href?: string }) {
  return href ? (
    <Link href={href} className="tag" style={{ textDecoration: "none" }}>
      {tag}
    </Link>
  ) : (
    <span className="tag">{tag}</span>
  );
}

/**
 * Inbox (build pack §12): one conversation with the desk. Every message about every request, quote and trip
 * is here, oldest first, each tagged with its record; "General" is for anything else. Desk replies show as "Desk".
 */
export default function AgentMessagesView() {
  const params = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [about, setAbout] = useState<string>("GEN");
  const [show, setShow] = useState<string>("all");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const reload = React.useCallback(async () => {
    try {
      const res = await api.curator.threadAll();
      setData(res.data);
      setError(null);
      // Opening the Inbox reads the desk's messages: refresh the header badge
      if (res.data && res.data.unread) window.dispatchEvent(new Event("curator-messages-changed"));
    } catch (err: any) {
      setError(err?.message || "Messages could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    const tick = () => document.visibilityState === "visible" && reload();
    const t = setInterval(tick, 30000);
    return () => clearInterval(t);
  }, [reload]);

  const topics = data?.topics || [];
  const shown = useMemo(() => (data?.messages || []).filter((m) => show === "all" || m.key === show), [data, show]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [shown.length]);

  // Opened from a request, quote or trip ("Message desk"): choose it and show only its messages
  const wanted = params?.get("about") || "";
  const resolved = useRef(false);
  useEffect(() => {
    if (!data || resolved.current || !wanted) return;
    resolved.current = true;
    const pick = (key: string) => {
      setAbout(key);
      setShow(key);
    };
    if (data.topics.some((t) => t.key === wanted)) return pick(wanted);
    // A quote or trip id: the server knows which conversation it belongs to
    api.curator
      .thread(wanted)
      .then((r) => r?.data?.key && data.topics.some((t) => t.key === r.data.key) && pick(r.data.key))
      .catch(() => undefined);
  }, [data, wanted]);

  // Keep the "About" choice valid
  useEffect(() => {
    if (topics.length && !topics.some((t) => t.key === about) && (resolved.current || !wanted)) setAbout("GEN");
  }, [topics, about, wanted]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.curator.sendThread(about, body);
      setText("");
      await reload();
    } catch (err: any) {
      toast(err?.message || "The message could not be sent.", "error");
    } finally {
      setSending(false);
    }
  };

  // Choosing what a message is about also filters the conversation to that request, quote or trip (General shows everything)
  const pickAbout = (key: string) => {
    setAbout(key);
    setShow(key === "GEN" ? "all" : key);
  };
  const pickShow = (key: string) => {
    setShow(key);
    if (key !== "all") setAbout(key);
  };
  const shownTopic = show === "all" ? null : topics.find((t) => t.key === show);

  const topicLabel = (t: CuratorThreadTopic) => (t.key === "GEN" ? "General" : [t.tag, t.label].filter(Boolean).join(" · "));

  return (
    <div>
      <div className="ph">
        <h1>Inbox</h1>
        {data && topics.length > 1 && (
          <div className="acts">
            <select className="in" style={{ width: "auto" }} value={show} onChange={(e) => pickShow(e.target.value)}>
              <option value="all">Everything</option>
              {topics.map((t) => (
                <option key={t.key} value={t.key}>
                  {topicLabel(t)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        <div className="card">
          {shownTopic ? (
            <p className="s" style={{ marginTop: 0 }}>
              Showing only <span className="tag">{shownTopic.tag || topicLabel(shownTopic)}</span>
              {shownTopic.label ? ` · ${shownTopic.label}` : ""} ·{" "}
              <span className="link" onClick={() => pickShow("all")}>
                Show everything
              </span>
            </p>
          ) : (
            <p className="s" style={{ marginTop: 0 }}>
              One conversation with the desk. Each message is tagged with its request, quote or trip. Pick one below to see only its messages.
            </p>
          )}
          <div style={{ maxHeight: 560, overflowY: "auto" }}>
            {shown.length === 0 && (
              <p className="s">{shownTopic ? "No messages about this yet. Write to the desk below." : "No messages yet. Write to the desk below; choose what it is about, or General."}</p>
            )}
            {shown.map((m) => (
              <div key={`${m.key}-${m.id}`} className={`bub ${m.system || m.fromDesk ? "them" : "mine"}`}>
                <Tag tag={m.tag} href={m.href} />
                <span style={{ whiteSpace: "pre-wrap" }}>{m.text}</span>
                <div className="mu" style={{ marginTop: 3 }}>
                  {m.system ? "Update" : m.fromDesk ? "Desk" : "You"} · {dayLabel(m.at)} {stamp(m.at)}
                </div>
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <select className="in" style={{ width: 220, flex: "none" }} value={about} onChange={(e) => pickAbout(e.target.value)} title="What the message is about · also filters the conversation">
              {topics.map((t) => (
                <option key={t.key} value={t.key}>
                  {topicLabel(t)}
                </option>
              ))}
            </select>
            <input
              className="in"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && send()}
              placeholder={`Write a message${about && about !== "GEN" ? ` · tagged ${topics.find((t) => t.key === about)?.tag || ""}` : ""}`}
            />
            <button type="button" className="btn p" onClick={send} disabled={sending || !text.trim()}>
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
