"use client";

/**
 * Shared layout of the printed documents (A4): FE5556 OrbAero visual system,
 * letterhead with SVG mark, meta grid, sections, boxes, stamps, and footer.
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
  return <span className={`doc-ph ${className}`}>[{label}]</span>;
}

export function useDocSettings(): AppSettings {
  const { settings } = useAviation();
  const s = settings || initialSettings;
  return { ...initialSettings, ...s, company: { ...initialSettings.company, ...(s.company || {}) } } as AppSettings;
}

/** The company's legal line printed in every footer (Settings -> Company). */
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

/** OrbAero geometric arc & aircraft mark (FE5556). */
function BrandMark() {
  return (
    <svg viewBox="0 0 64 64" width={44} height={44} fill="none" className="shrink-0 block" aria-hidden="true">
      <path d="M51 34 A19 19 0 1 1 38 14" stroke="#1E2D44" strokeWidth={2.4} strokeLinecap="round" />
      <path d="M16 40 C26 30 37 22 49 17" stroke="#B6924F" strokeWidth={1.3} strokeDasharray="2.5 3" strokeLinecap="round" />
      <path d="M48 16 L43 22 L46 23 L48 27 L52 17 Z" fill="#1E2D44" />
    </svg>
  );
}

/** One A4 page (design: 794 x 1123 px, FE5556 padding and pinned footer). */
export function DocPage({ children, footerLeft, page, pages }: { children: React.ReactNode; footerLeft: string; page: number; pages: number }) {
  const { company } = useDocSettings();
  const ref = String(footerLeft || "").split(" · ")[0];
  return (
    <div className="doc-page w-full max-w-[794px] mx-auto min-h-[1123px] bg-white text-[#1E2D44] px-[60px] pt-[44px] pb-[28px] shadow-[0_8px_28px_rgba(30,45,68,0.10)] rounded-[2px] mb-8 print:mb-0 print:shadow-none print:rounded-none flex flex-col box-border break-after-page">
      <div className="flex-1" data-doc-body>
        {children}
      </div>
      <div
        data-doc-footer
        className="mt-5 pt-[7px] border-t border-[#D6CCBA] flex items-baseline justify-between gap-3 text-[10.5px] text-[#4A5566] select-none"
      >
        <span>{legalLine(company) || <Ph label="company legal details (Settings -> Company)" />}</span>
        <span className="whitespace-nowrap">
          {ref ? `${ref} · ` : ""}
          <span data-doc-pageno>
            Page {page} / {pages}
          </span>
        </span>
      </div>
    </div>
  );
}

/** Kept for templates that still import it: the brand sits in DocHeader. */
export function Letterhead() {
  return null;
}

/** Brand mark + serif wordmark on the left, document type & Cormorant Garamond ID on the right. */
export function DocHeader({ title, id, extra }: { title: string; id?: React.ReactNode; extra?: React.ReactNode }) {
  const settings = useDocSettings();
  const c: any = settings.company || {};
  const brand = String(c.clientName || c.name || "OrbAero").trim();
  const legal = String(c.legalEntity || "").trim();
  const place = String(c.address || "")
    .split(",")
    .slice(-2)
    .join(",")
    .trim();
  const by = legal && legal.toLowerCase().split(" ")[0] !== brand.toLowerCase() ? `by ${legal}` : legal;
  const subline = [by || brand, place].filter(Boolean).join(" · ");

  return (
    <div className="flex justify-between items-start gap-6 border-b-[1.5px] border-[#1E2D44] pb-[14px] mb-[14px]">
      <div className="flex items-center gap-[14px] min-w-0">
        <BrandMark />
        <div className="min-w-0">
          <div className="doc-serif font-semibold text-[28px] tracking-[0.04em] text-[#1E2D44] leading-[1.02]">{brand}</div>
          {subline && <div className="text-[11px] font-medium tracking-[0.04em] text-[#4A5566] mt-[2px]">{subline}</div>}
        </div>
      </div>
      <div className="text-right shrink-0">
        <div className="text-[11px] font-bold tracking-[0.22em] text-[#7A5F2E] uppercase">{title}</div>
        {id ? (
          <div className="doc-serif font-semibold text-[24px] tracking-[0.02em] text-[#1E2D44] leading-[1.1] mt-[3px]">
            {typeof id === "string" && parseId(id) ? <Oid id={id} className="oid-print" /> : id}
          </div>
        ) : null}
        {extra ? <div className="mt-[4px]">{extra}</div> : null}
      </div>
    </div>
  );
}

/** Three-column details block under the header. */
export function MetaGrid({ items }: { items: { label: string; value: React.ReactNode; mono?: boolean }[] }) {
  return (
    <div className="grid grid-cols-3 gap-x-[20px] gap-y-[10px] mb-[12px]">
      {items.map((m) => (
        <div key={m.label} className="min-w-0">
          <div className="text-[11px] font-bold tracking-[0.14em] text-[#4A5566] uppercase mb-[2px]">{m.label}</div>
          <div className="text-[13px] text-[#1E2D44]">
            {m.mono && typeof m.value === "string" && parseId(m.value) ? <Oid id={m.value} className="oid-print" /> : m.value}
          </div>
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

/** Gold-edged warm-stone note ("How to book", reasons for a revision, instructions). */
export const GoldBox = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`doc-box gold ${className}`}>{children}</div>
);

/** Plain warm-stone callout box (#F7F3EC). */
export const Box = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`doc-box ${className}`}>{children}</div>
);

/** Navy-bordered confirmation box (Charter Agreement). */
export const ConfirmBox = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`doc-confirm ${className}`}>{children}</div>
);

/** Outlined stamp (SIGNED ONLINE, AUTHORISED BY THE MD, UNPAID / PAID). */
export const Stamp = ({ children, tone = "green" }: { children: React.ReactNode; tone?: "green" | "red" | "blue" | "amber" }) => (
  <span className={`doc-stamp ${tone === "blue" ? "blue" : tone === "red" ? "red" : tone === "amber" ? "amber" : ""}`}>{children}</span>
);

/** Small gold "Recommended" badge. */
export const RecBadge = () => <span className="doc-rec ml-2">Recommended</span>;

/** Table cell classes matching FE5556 (table.doc-d). */
export const thCls = "text-left text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#4A5566] py-[8px] px-[6px] border-b-[1.5px] border-[#1E2D44]";
export const nvThCls =
  "text-left text-[10.5px] font-bold tracking-[0.08em] uppercase text-white bg-[#1E2D44] py-[8px] px-[10px] border-b-0 first:rounded-tl-[6px] last:rounded-tr-[6px]";
export const tdCls = "px-[6px] py-[5px] border-b border-[#EFE9DF] align-top text-[#1E2D44]";
export const nvTdCls = "px-[10px] py-[7px] border-b border-[#EFE9DF] align-top text-[#1E2D44]";
export const numCls = "text-right whitespace-nowrap";
export const totCls = "px-[6px] py-[11px] border-t-[1.5px] border-[#1E2D44] border-b border-[#D6CCBA] font-bold text-[15px] text-[#1E2D44]";
export const subCls = "px-[6px] py-[5px] border-b border-[#EFE9DF] text-[#4A5566]";

export const Label = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`text-[11px] font-bold tracking-[0.14em] uppercase text-[#4A5566] ${className}`}>{children}</div>
);

export const Section = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <h2 className={`doc-h2 doc-serif ${/\bmt-/.test(className) ? "" : "mt-[16px]"} ${/\bmb-/.test(className) ? "" : "mb-[6px]"} ${className}`}>
    {children}
  </h2>
);

export function PartyBlock({ label, party }: { label: string; party: { name: string; attn: string; lines: string[]; account: string } }) {
  return (
    <div>
      <Label className="mb-1.5">{label}</Label>
      <div className="font-bold text-[#1E2D44]">{party.name || <Ph label="Client name" />}</div>
      {party.attn && <div>Attn: {party.attn}</div>}
      {party.lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
      {party.account && (
        <div>
          Account {parseId(party.account) ? <Oid id={party.account} className="oid-print" /> : <span className={mono}>{party.account}</span>}
        </div>
      )}
    </div>
  );
}

export function RepBlock({ label, rep }: { label: string; rep: { name: string; email: string; phone: string } }) {
  return (
    <div>
      <Label className="mb-1.5">{label}</Label>
      <div className="font-semibold text-[#1E2D44]">{rep.name || <Ph label="Representative" />}</div>
      {rep.email && <div>{rep.email}</div>}
      {rep.phone && <div>{rep.phone}</div>}
    </div>
  );
}

export function PhotoBox({ src, label }: { src?: string; label: string }) {
  return (
    <div className="h-[64px] rounded-[6px] bg-[#EFE9DF] overflow-hidden flex items-center justify-center text-[11px] text-[#4A5566]">
      {src ? <img src={src} alt={label} className="w-full h-full object-cover" /> : label}
    </div>
  );
}

/** Table row with a stone divider; amount right-aligned. */
export function AmountRow({ label, amount, bold = false, border = "light" }: { label: React.ReactNode; amount: React.ReactNode; bold?: boolean; border?: "light" | "dark" | "none" }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-6 px-[6px] py-[7px] ${
        border === "dark" ? "border-b-[1.5px] border-[#1E2D44]" : border === "light" ? "border-b border-[#EFE9DF]" : ""
      } ${bold ? "font-bold" : ""}`}
    >
      <span>{label}</span>
      <span className="whitespace-nowrap text-right">{amount}</span>
    </div>
  );
}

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

/** Aircraft photos on a document: every stored photo, in a stone-rounded grid (no empty boxes). */
export function DocPhotos({ photos, height = 104 }: { photos: { src: string; label: string; group?: string }[]; height?: number }) {
  if (!photos.length) return null;
  const grid = (list: { src: string; label: string }[], h: number) => {
    const cols = list.length <= 2 ? list.length : list.length === 3 ? 3 : 2;
    return (
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 8 }}>
        {list.map((p) => (
          <div key={p.src} className="rounded-[6px] bg-[#EFE9DF] overflow-hidden" style={{ height: list.length > 3 ? Math.round(h * 0.8) : h }}>
            <img src={p.src} alt={p.label} className="w-full h-full object-cover" />
          </div>
        ))}
      </div>
    );
  };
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
            {g.title && <div className="text-[11px] font-bold text-[#1E2D44] mb-[4px]">{g.title}</div>}
            {grid(g.list, h)}
          </div>
        ))}
      </div>
    );
  }
  return grid(photos, height);
}
