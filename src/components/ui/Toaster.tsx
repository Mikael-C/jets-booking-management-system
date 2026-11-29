"use client";

/**
 * App-wide toast messages. Call toast("Message sent to the desk") from anywhere;
 * the Toaster lives in the root layout, so a toast survives a page change.
 */
import React, { useEffect, useState } from "react";

export type ToastTone = "success" | "error" | "info";
interface ToastItem {
  id: number;
  text: string;
  tone: ToastTone;
}

const EVENT = "orbelo-toast";

export function toast(text: string, tone: ToastTone = "success") {
  if (typeof window === "undefined" || !text) return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { text, tone } }));
}

export default function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    let n = 0;
    const onToast = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const id = Date.now() + n++;
      setItems((prev) => [...prev.slice(-3), { id, text: String(d.text || ""), tone: (d.tone as ToastTone) || "success" }]);
      window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), d.tone === "error" ? 6000 : 4000);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);

  if (!items.length) return null;
  // Prototype toast: dark ink panel, bottom right; an error keeps a thin red edge so it is not missed
  return (
    <div
      style={{ position: "fixed", bottom: 22, right: 22, zIndex: 100, display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-end", pointerEvents: "none" }}
      className="print:hidden"
      aria-live="polite"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
          style={{
            pointerEvents: "auto",
            background: "#16202b",
            color: "#fff",
            padding: "11px 16px",
            borderRadius: 10,
            fontSize: 14,
            lineHeight: 1.45,
            maxWidth: 380,
            fontFamily: "'IBM Plex Sans',system-ui,sans-serif",
            borderLeft: t.tone === "error" ? "3px solid #e0675e" : undefined,
            cursor: "pointer"
          }}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
