"use client";

import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Ref, Thread, type ThreadMsg } from "@/components/ui/proto";
import { toast } from "@/components/ui/Toaster";

/**
 * Messages with the Curator about one quote or trip (prototype: "Messages · QUO-…"): the same conversation as the
 * Curator's channel and Inbox, filtered to the request or trip this quote belongs to.
 */
export default function QuoteMessagesCard({ refLabel, requestId, tripId, curatorName }: { refLabel: string; requestId?: string; tripId?: string; curatorName?: string }) {
  const [msgs, setMsgs] = useState<ThreadMsg[] | null>(null);
  const [key, setKey] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.curatorInbox.list();
      const threads: any[] = res?.data?.threads || [];
      const ids = [requestId, tripId].filter(Boolean).map((x) => String(x).toUpperCase());
      const match = threads.filter(
        (t) => ids.includes(String(t.requestId || "").toUpperCase()) || (t.related?.request && ids.includes(String(t.related.request).toUpperCase()))
      );
      setKey(match[0]?.requestId || requestId || tripId || "");
      const list = match
        .flatMap((t) => (t.messages || []).map((m: any) => ({ ...m, tag: t.requestId })))
        .sort((a: any, b: any) => new Date(a.at).getTime() - new Date(b.at).getTime())
        .map((m: any) => ({
          id: m.id,
          mine: !m.fromCurator,
          tag: refLabel,
          text: m.text,
          who: m.fromCurator ? m.from || curatorName || "Curator" : m.from || "Desk",
          at: (() => {
            const d = new Date(m.at);
            return Number.isNaN(d.getTime())
              ? ""
              : d.toDateString() === new Date().toDateString()
                ? `Today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
                : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
          })()
        }));
      setMsgs(list);
      setError(null);
      const unread = match.filter((t) => t.unread > 0);
      if (unread.length) {
        Promise.all(unread.map((t) => api.curatorInbox.read(t.requestId).catch(() => undefined))).then(() => window.dispatchEvent(new Event("orbelo-badges-changed")));
      }
    } catch (err: any) {
      setError(err?.message || "Messages could not be loaded.");
      setMsgs([]);
    }
  }, [requestId, tripId, refLabel, curatorName]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="card">
      <h2>
        Messages · <Ref value={refLabel} />
      </h2>
      {msgs === null ? (
        <p className="mu">Loading…</p>
      ) : (
        <Thread
          messages={msgs}
          tag={refLabel}
          onSend={async (text) => {
            if (!key) {
              toast("This quote has no Curator conversation yet.", "error");
              throw new Error("no thread");
            }
            try {
              await api.curatorInbox.reply(key, text);
              await load();
            } catch (err: any) {
              toast(err?.message || "The message could not be sent.", "error");
              throw err;
            }
          }}
          note={error ? error : <>Same conversation as the Curator&rsquo;s channel and Inbox, filtered to {refLabel}.</>}
        />
      )}
    </div>
  );
}
