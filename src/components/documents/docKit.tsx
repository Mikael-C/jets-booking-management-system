"use client";

/**
 * Shared layout of the printed documents (A4): letterhead, meta block, sections, footer.
 * Company details always come from Settings; a missing setting prints as a highlighted
 * [placeholder] so it is easy to spot and fill in.
 */
import React from "react";
import Oid, { parseId } from "@/components/ui/Oid";
import type { AppSettings } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import { initialSettings } from "@/data/initialSettings";
import { api } from "@/lib/api";

export const mono = "font-mono";

/** Highlighted placeholder, or the value when there is one. */
export function Ph({ value, label, className = "" }: { value?: React.ReactNode; label: string; className?: string }) {
  const empty = value === undefined || value === null || (typeof value === "string" && !value.trim());
  if (!empty) return <>{value}</>;
  return <span className={`bg-[#FEF3C7] text-[#8A5A00] px-1 rounded-[3px] ${className}`}>[{label}]</span>;
}

export function useDocSettings(): AppSettings {
  const { settings } = useAviation();
  const s = settings || initialSettings;
  return { ...initialSettings, ...s, company: { ...initialSettings.company, ...(s.company || {}) } } as AppSettings;
}

/** The company's legal line printed in every footer (Settings → Company). */
function legalLine(company: AppSettings["company"]) {
  const c: any = company || {};
  return [
    c.legalEntity || c.name,
    c.address,
    c.registrationNumber ? `FN ${c.registrationNumber}` : c.commercialRegistry,
    c.vatNumber ? `VAT ${c.vatNumber}` : "",
    c.email,
    c.phone24_7 || c.phone
  ]
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .join(" · ");
}

/** One A4 page (design: 794 × 1123 px, legal line and "REF · page n of N" in the footer). */
export function DocPage({ children, footerLeft, page, pages }: { children: React.ReactNode; footerLeft: string; page: number; pages: number }) {
  const { company } = useDocSettings();
  const ref = String(footerLeft || "").split(" · ")[0];
  return (
    <div className="doc-page w-full max-w-[794px] mx-auto min-h-[1123px] bg-white text-[#16202b] px-[60px] pt-[56px] pb-[28px] shadow-xl border border-slate-200 mb-8 print:mb-0 print:border-none print:shadow-none flex flex-col box-border font-sans text-[12.5px] leading-[1.5] break-after-page">
      <div className="flex-1" data-doc-body>
        {children}
      </div>
      <div data-doc-footer className="mt-8 pt-2 border-t border-[#e3e6ea] flex items-start justify-between gap-3 text-[9.5px] text-[#7a838d] select-none">
        <span>{legalLine(company) || <Ph label="company legal details (Settings → Company)" />}</span>
        <span data-doc-pageno className="whitespace-nowrap">
          {ref} · page {page} of {pages}
        </span>
      </div>
    </div>
  );
}

/** Kept for the templates that still call it: the brand now sits in the document header (TitleBlock). */
export function Letterhead() {
  return null;
}

/** Brand on the left ("ORBELO · by OrbAero GmbH · Linz, Austria"), the document type and number on the right. */
export function DocHeader({ title, id, extra }: { title: string; id?: React.ReactNode; extra?: React.ReactNode }) {
  const settings = useDocSettings();
  const c: any = settings.company || {};
  const brand = String(c.clientName || c.name || "ORBELO").toUpperCase();
  const legal = String(c.legalEntity || "").trim();
  const place = String(c.address || "").split(",").slice(-2).join(",").trim();
  const by = legal && legal.toUpperCase().split(" ")[0] !== brand ? `by ${legal}` : legal;
  return (
    <div className="flex justify-between items-start border-b-2 border-[#16202b] pb-[14px] mb-[18px]">
      <div>
        <div className="font-semibold tracking-[0.22em] text-[18px] leading-tight">{brand}</div>
        <div className="text-[11px] text-[#7a838d] mt-[2px]">{[by, place].filter(Boolean).join(" · ")}</div>
      </div>
      <div className="text-right">
        <div className="text-[11px] tracking-[0.12em] text-[#7a838d] uppercase">{title}</div>
        {id ? <div className="text-[18px] mt-[2px]">{typeof id === "string" && parseId(id) ? <Oid id={id} className="oid-print" /> : id}</div> : null}
        {extra}
      </div>
    </div>
  );
}

/** Three-column details block under the header. */
export function MetaGrid({ items }: { items: { label: string; value: React.ReactNode; mono?: boolean }[] }) {
  return (
    <div className="grid grid-cols-3 gap-x-[18px] gap-y-[10px] mb-[18px]">
      {items.map((m) => (
        <div key={m.label} className="min-w-0">
          <div className="text-[10.5px] text-[#7a838d] uppercase tracking-[0.06em]">{m.label}</div>
          <div className={m.mono ? mono : ""}>{m.mono && typeof m.value === "string" && parseId(m.value) ? <Oid id={m.value} className="oid-print" /> : m.value}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * Header plus details. The document number is `id`, or else the first mono item of `meta`;
 * every other item prints in the three-column grid.
 */
export function TitleBlock({
  title,
  meta,
  id,
  extra
}: {
  title: string;
  meta: { label: string; value: React.ReactNode; mono?: boolean }[];
  id?: React.ReactNode;
  extra?: React.ReactNode;
}) {
  const idItem = id === undefined ? meta.find((m) => m.mono) : undefined;
  const rest = meta.filter((m) => m !== idItem);
  return (
    <>
      <DocHeader title={title} id={id !== undefined ? id : (idItem?.value as any)} extra={extra} />
      {rest.length ? <MetaGrid items={rest} /> : null}
    </>
  );
}

/** Gold-edged note ("How to book", reasons for a revision). */
export const GoldBox = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`border border-[#e3e6ea] border-l-[3px] border-l-[#b8913f] bg-[#fcfaf5] rounded-[6px] px-3 py-[10px] my-2 ${className}`}>{children}</div>
);
/** Plain bordered box. */
export const Box = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`border border-[#e3e6ea] rounded-[6px] px-3 py-[10px] my-2 ${className}`}>{children}</div>
);
/** Outlined stamp (SIGNED ONLINE, AUTHORISED BY THE MD). */
export const Stamp = ({ children, tone = "green" }: { children: React.ReactNode; tone?: "green" | "red" | "blue" }) => (
  <span
    className="inline-block rounded-[4px] px-2 py-[2px] text-[10.5px] font-semibold tracking-[0.05em]"
    style={{ border: `1.5px solid ${tone === "red" ? "#9b2c25" : tone === "blue" ? "#1f4f80" : "#2e6b3f"}`, color: tone === "red" ? "#9b2c25" : tone === "blue" ? "#1f4f80" : "#2e6b3f" }}
  >
    {children}
  </span>
);
/** Small gold "Recommended" badge. */
export const RecBadge = () => <span className="inline-block bg-[#f6eedb] text-[#7a5c1c] text-[10px] px-[7px] py-[1px] rounded-full ml-[6px] font-medium">Recommended</span>;
/** Table cell classes of the design (table.d). */
export const tdCls = "px-[6px] py-[6px] border-b border-[#e3e6ea] align-top";
export const numCls = "text-right whitespace-nowrap";
export const totCls = "px-[6px] pt-[7px] pb-[6px] border-t-2 border-[#16202b] font-semibold text-[13.5px]";
export const subCls = "px-[6px] py-[6px] border-b border-[#e3e6ea] text-[#4d5763]";

export const Label = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`text-[11px] font-semibold tracking-[0.12em] uppercase text-[#4B5563] ${className}`}>{children}</div>
);
export const Section = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <h3 className={`text-[13px] font-semibold text-[#16202b] m-0 pb-1 border-b border-[#e3e6ea] ${/\bmt-/.test(className) ? "" : "mt-[18px]"} ${/\bmb-/.test(className) ? "" : "mb-[6px]"} ${className}`}>{children}</h3>
);

export function PartyBlock({ label, party }: { label: string; party: { name: string; attn: string; lines: string[]; account: string } }) {
  return (
    <div>
      <Label className="mb-2">{label}</Label>
      <div className="font-bold">{party.name || <Ph label="Client name" />}</div>
      {party.attn && <div>Attn: {party.attn}</div>}
      {party.lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
      {party.account && (
        <div>
          Account <span className={mono}>{party.account}</span>
        </div>
      )}
    </div>
  );
}

export function RepBlock({ label, rep }: { label: string; rep: { name: string; email: string; phone: string } }) {
  return (
    <div>
      <Label className="mb-2">{label}</Label>
      <div>{rep.name || <Ph label="Representative" />}</div>
      {rep.email && <div>{rep.email}</div>}
      {rep.phone && <div>{rep.phone}</div>}
    </div>
  );
}

export function PhotoBox({ src, label }: { src?: string; label: string }) {
  return (
    <div className="h-[64px] rounded-[6px] border border-[#D1D5DB] bg-[#F3F4F6] overflow-hidden flex items-center justify-center text-[11px] text-[#6B7280]">
      {src ? <img src={src} alt={label} className="w-full h-full object-cover" /> : label}
    </div>
  );
}

/** Table row with a light divider; amount right-aligned. */
export function AmountRow({ label, amount, bold = false, border = "light" }: { label: React.ReactNode; amount: React.ReactNode; bold?: boolean; border?: "light" | "dark" | "none" }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-6 px-[6px] py-[7px] ${
        border === "dark" ? "border-b-2 border-[#111827]" : border === "light" ? "border-b border-[#E5E7EB]" : ""
      } ${bold ? "font-bold" : ""}`}
    >
      <span>{label}</span>
      <span className="whitespace-nowrap text-right">{amount}</span>
    </div>
  );
}

export const thCls = "text-left text-[10.5px] font-medium tracking-[0.04em] uppercase text-[#7a838d] py-[5px] px-[6px] border-b border-[#16202b]";

/** The trip's money ledger (invoices, credit notes, payments) from the backend; null while loading or offline. */
export function useLedger(bookingId?: string) {
  const [ledger, setLedger] = React.useState<any | null>(null);
  const [state, setState] = React.useState<"loading" | "ready" | "error">("loading");
  React.useEffect(() => {
    if (!bookingId) {
      setState("error");
      return;
    }
    let alive = true;
    setState("loading");
    api.registry
      .ledger(bookingId)
      .then((res: any) => {
        if (!alive) return;
        setLedger(res?.data || null);
        setState(res?.data ? "ready" : "error");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, [bookingId]);
  return { ledger, state };
}

/** Aircraft photos on a document: every stored photo, in a grid (no empty boxes). */
export function DocPhotos({ photos, height = 110 }: { photos: { src: string; label: string; group?: string }[]; height?: number }) {
  if (!photos.length) return null;
  const grid = (list: { src: string; label: string }[], h: number) => {
    const cols = list.length <= 2 ? list.length : list.length === 3 ? 3 : 2;
    return (
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 8 }}>
        {list.map((p) => (
          <div key={p.src} className="rounded-[6px] border border-[#D1D5DB] bg-[#F3F4F6] overflow-hidden" style={{ height: list.length > 3 ? Math.round(h * 0.8) : h }}>
            <img src={p.src} alt={p.label} className="w-full h-full object-cover" />
          </div>
        ))}
      </div>
    );
  };
  // Different aircraft per leg: each leg's photos under its own heading, so it is clear which aircraft flies which leg
  if (photos.some((p) => p.group)) {
    const groups: { title: string; list: { src: string; label: string }[] }[] = [];
    photos.forEach((p) => {
      const title = p.group || "";
      const g = groups.find((x) => x.title === title);
      if (g) g.list.push(p);
      else groups.push({ title, list: [p] });
    });
    const h = groups.length > 2 ? Math.round(height * 0.7) : Math.round(height * 0.85);
    return (
      <div style={{ display: "grid", gap: 10 }}>
        {groups.map((g) => (
          <div key={g.title} style={{ breakInside: "avoid" }}>
            {g.title && <div className="text-[11px] font-bold text-[#111827] mb-[4px]">{g.title}</div>}
            {grid(g.list, h)}
          </div>
        ))}
      </div>
    );
  }
  return grid(photos, height);
}
