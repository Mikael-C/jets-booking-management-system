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
  const inner = tag === "General" ? <span>General</span> : <Oid id={tag} />;
  const cls = "inline-flex items-center text-[12px] font-semibold text-[#C9A24A]";
  return href ? (
    <Link href={href} className={`${cls} hover:underline`}>
      {inner}
    </Link>
  ) : (
    <span className={cls}>{inner}</span>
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

  let lastDay = "";
  const topicLabel = (t: CuratorThreadTopic) => (t.key === "GEN" ? "General" : [t.tag, t.label].filter(Boolean).join(" · "));

  return (
    <div>
      <PageTitle title="Inbox" sub="Your conversation with the desk. Each message shows the request, quote or trip it is about." />
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        <div className={`${cardCls} overflow-hidden flex flex-col min-h-[560px]`}>
          <div className="px-5 py-3 border-b border-white/[0.07] flex flex-wrap items-center gap-3 justify-between">
            <div className="text-[14px] text-[#93A1B5]">{data.messages.length ? `${data.messages.length} message${data.messages.length === 1 ? "" : "s"}` : "No messages yet"}</div>
            <label className="flex items-center gap-2 text-[13px] text-[#93A1B5]">
              Show
              <select value={show} onChange={(e) => setShow(e.target.value)} className={`${fieldCls} !w-auto !py-1.5 !text-[13px]`}>
                <option value="all">Everything</option>
                {topics.map((t) => (
                  <option key={t.key} value={t.key}>
                    {topicLabel(t)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[560px] px-5 py-4 space-y-3">
            {shown.length === 0 && <div className="py-16 text-center text-[14px] text-[#93A1B5]">Write to the desk below. Choose what it is about, or General.</div>}
            {shown.map((m) => {
              const d = dayLabel(m.at);
              const showDay = d !== lastDay;
              lastDay = d;
              return (
                <React.Fragment key={`${m.key}-${m.id}`}>
                  {showDay && <div className="text-center text-[12px] font-semibold text-[#5F6E82] uppercase tracking-wider py-1">{d}</div>}
                  {m.system ? (
                    <div className="flex justify-center">
                      <div className="max-w-[86%] text-center text-[13px] text-[#A8B3C2] bg-white/[0.03] border border-white/[0.06] rounded-xl px-4 py-2">
                        <div className="flex items-center justify-center gap-2 mb-0.5 text-[12px] text-[#93A1B5]">
                          <Tag tag={m.tag} href={m.href} />
                          <span>·</span>
                          <span>{stamp(m.at)}</span>
                        </div>
                        {m.text}
                      </div>
                    </div>
                  ) : (
                    <div className={`flex ${m.fromDesk ? "justify-start" : "justify-end"}`}>
                      <div
                        className={`max-w-[78%] rounded-2xl px-4 py-2.5 ${
                          m.fromDesk ? "bg-[#162131] border border-[#1E2A3B] rounded-bl-md" : "bg-[#C9A24A]/15 border border-[#C9A24A]/30 rounded-br-md"
                        }`}
                      >
                        <div className="flex items-center gap-2 text-[12px] text-[#93A1B5] mb-1">
                          <span className="font-semibold text-[#C7D0DC]">{m.fromDesk ? "Desk" : "You"}</span>
                          <span>·</span>
                          <Tag tag={m.tag} href={m.href} />
                          <span>·</span>
                          <span>{stamp(m.at)}</span>
                        </div>
                        <div className="text-[15px] text-[#E8EDF3] whitespace-pre-wrap leading-relaxed">{m.text}</div>
                      </div>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
            <div ref={endRef} />
          </div>

          <div className="border-t border-white/[0.07] p-4 space-y-2">
            <label className="flex items-center gap-2 text-[13px] text-[#93A1B5]">
              About
              <select value={about} onChange={(e) => setAbout(e.target.value)} className={`${fieldCls} !py-1.5 !text-[13px] flex-1 min-w-0`}>
                {topics.map((t) => (
                  <option key={t.key} value={t.key}>
                    {topicLabel(t)}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end gap-2">
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
                }}
                rows={2}
                placeholder="Write to the desk… (Ctrl+Enter sends)"
                className={`${fieldCls} flex-1 resize-none`}
              />
              <button
                type="button"
                onClick={send}
                disabled={sending || !text.trim()}
                className="bg-[#C9A24A] text-[#0B121C] text-[14px] font-bold px-5 py-2.5 rounded-lg disabled:opacity-40"
              >
                {sending ? "Sending…" : "Send"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
