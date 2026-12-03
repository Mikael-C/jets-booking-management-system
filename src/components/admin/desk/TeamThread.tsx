"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

type TeamMsg = { id: string; who: string; email: string; role: string; text: string; at: string; mine: boolean };

const stamp = (v: string) => {
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  const today = new Date();
  const y = new Date(today.getTime() - 86400000);
  const t = d.toTimeString().slice(0, 5);
  if (d.toDateString() === today.toDateString()) return `Today ${t}`;
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${t}`;
};

/** Inbox → Team (prototype): one conversation for the desk staff. Curators never see it. */
export default function TeamThread() {
  const [rows, setRows] = useState<TeamMsg[] | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.team.list();
      setRows(r.data);
      setError("");
    } catch (err: any) {
      setError(err?.message || "The team messages could not be loaded.");
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 20000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [rows?.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const r = await api.team.send(body);
      setRows((x) => [...(x || []), r.data]);
      setText("");
    } catch (err: any) {
      toast(err?.message || "The message could not be sent.", "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="card">
      <div style={{ maxHeight: 560, overflowY: "auto" }}>
        {error && (
          <p className="s" style={{ color: "var(--red)" }}>
            {error}{" "}
            <span className="link" onClick={load}>
              Try again
            </span>
          </p>
        )}
        {!rows && !error && <p className="s">Loading…</p>}
        {rows && rows.length === 0 && <p className="s">No team messages yet. Write the first one below.</p>}
        {(rows || []).map((m) => (
          <div key={m.id} className={`bub ${m.mine ? "mine" : "them"}`}>
            <b>{m.mine ? "You" : String(m.who || "").split(" ")[0]}</b> · <span style={{ whiteSpace: "pre-wrap" }}>{m.text}</span>
            <div className="mu">{stamp(m.at)}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <input
          className="in"
          placeholder="Write to the team"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && send()}
        />
        <button type="button" className="btn p" onClick={send} disabled={sending || !text.trim()}>
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}
