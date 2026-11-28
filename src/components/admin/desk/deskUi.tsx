"use client";

import React, { useEffect } from "react";
import { X } from "lucide-react";

/** Small shared pieces for the desk pages added in the revamp (Curators, channel, Direct clients, Documents). */

export const deskBtn =
  "inline-flex items-center justify-center gap-1.5 bg-[#0f172a] text-white text-[13px] font-semibold px-4 py-2 rounded-lg hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors";
export const deskGhostBtn =
  "inline-flex items-center justify-center gap-1.5 bg-white text-slate-800 border border-slate-200 text-[13px] font-semibold px-4 py-2 rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors";
export const deskField =
  "w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-[13px] text-slate-900 focus:outline-none focus:border-slate-400";
export const deskLabel = "block text-[12px] font-semibold text-slate-500 mb-1";
export const deskTh = "text-left text-[12px] font-semibold uppercase tracking-wider text-slate-400 px-4 py-3 whitespace-nowrap";

/** Gold count badge; red when something is overdue (build pack §10). */
export function CountBadge({ n, red = false }: { n: number; red?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[12px] font-bold leading-none ${
        red ? "bg-rose-600 text-white" : "bg-[#E59700] text-[#0B1320]"
      }`}
    >
      {n}
    </span>
  );
}

export function DeskModal({ title, onClose, children, width = "max-w-lg" }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; width?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`bg-white rounded-xl shadow-xl w-full ${width} max-h-[90vh] overflow-y-auto`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h3 className="text-[15px] font-bold text-slate-900 m-0">{title}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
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
    <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => onChange(t.key)}
          className={`px-3.5 py-2.5 text-[13px] font-semibold whitespace-nowrap border-b-2 -mb-px flex items-center gap-1.5 transition-colors ${
            active === t.key ? "border-[#0f172a] text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          {t.label}
          {t.count ? <CountBadge n={t.count} red={t.red} /> : null}
        </button>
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
      <td colSpan={cols} className="px-4 py-8 text-center text-[13px] text-slate-400">
        {text}
      </td>
    </tr>
  );
}
