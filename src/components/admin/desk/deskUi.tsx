"use client";

import React, { useEffect } from "react";
import { X } from "lucide-react";

/** Small shared pieces for the desk pages added in the revamp (Curators, channel, Direct clients, Documents). */

// Prototype classes (src/app/ui.css): primary button, plain button, field, field label, table head
export const deskBtn = "btn p";
export const deskGhostBtn = "btn";
export const deskField = "in";
export const deskLabel = "f";
export const deskTh = "";

/** Gold count badge; red when something is overdue (build pack §10). */
export function CountBadge({ n, red = false }: { n: number; red?: boolean }) {
  if (!n) return null;
  return <span className={red ? "b red" : "b"}>{n}</span>;
}

/** A dialog in the prototype's card style. Escape or a click outside closes it. */
export function DeskModal({ title, onClose, children, width = "max-w-lg" }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; width?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const max = { "max-w-sm": 400, "max-w-md": 460, "max-w-lg": 540, "max-w-xl": 620, "max-w-2xl": 700, "max-w-3xl": 800, "max-w-4xl": 900 }[width] || 540;
  return (
    <div
      className="ds"
      style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(15,26,38,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="card" style={{ width: "100%", maxWidth: max, maxHeight: "90vh", overflowY: "auto", marginBottom: 0, boxShadow: "0 20px 50px -12px rgba(15,26,38,.35)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button type="button" onClick={onClose} className="btn ghost sm" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>{children}</div>
      </div>
    </div>
  );
}

export function DeskTabs<T extends string>({
  tabs,
  active,
  onChange
}: {
  tabs: { key: T; label: string; count?: number; red?: boolean }[];
  active: T;
  onChange: (k: T) => void;
}) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <a
          key={t.key}
          role="tab"
          tabIndex={0}
          aria-selected={active === t.key}
          className={active === t.key ? "on" : ""}
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onChange(t.key)}
        >
          {t.label}
          {t.count ? <CountBadge n={t.count} red={t.red} /> : null}
        </a>
      ))}
    </div>
  );
}

export const eur = (n: number, currency = "EUR") => {
  const sym = currency === "EUR" ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : `${currency} `;
  return `${sym} ${Number(n || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const shortDate = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

export function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className="s">
        {text}
      </td>
    </tr>
  );
}
