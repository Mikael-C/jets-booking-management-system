"use client";

/**
 * Shared look of the Curator portal: the approved prototype (cream page, white cards, gold accents).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import Oid from "@/components/ui/Oid";
import { api } from "@/lib/api";
import { normalizeBooking, useAviation } from "@/lib/aviationContext";
import type { DocumentType } from "@/lib/aviationContext";
import { invoiceDocBooking, creditNoteDocBooking } from "@/lib/financeDocs";

export const C = {
  page: "#0B121C",
  card: "#111A27",
  cardBorder: "#1E2A3B",
  field: "#0D1520",
  fieldBorder: "#263345",
  gold: "#C9A24A",
  goldHover: "#D7B05A",
  muted: "#93A1B5",
  text: "#E8EDF3"
};

// Prototype classes (src/app/ui.css): the Curator portal is the cream page with white cards
export const cardCls = "card";
export const fieldCls = "in";
export const labelCls = "f";
export const thCls = "";
export const tdCls = "";
export const goldLinkCls = "link";

export function PageTitle({ title, sub, right }: { title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="ph">
      <div>
        <h1>{title}</h1>
        {sub && <div className="s">{sub}</div>}
      </div>
      {right ? <div className="acts">{right}</div> : null}
    </div>
  );
}

export function Card({ children, className = "", title }: { children: React.ReactNode; className?: string; title?: React.ReactNode }) {
  return (
    <div className={`card ${className}`}>
      {title && <h2>{title}</h2>}
      {children}
    </div>
  );
}

export function GoldButton({
  children,
  onClick,
  disabled,
  type = "button",
  className = ""
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`btn p ${className}`}>
      {children}
    </button>
  );
}

export function GhostButton({
  children,
  onClick,
  disabled,
  className = ""
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`btn ${className}`}>
      {children}
    </button>
  );
}

export function FilterPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={active ? "btn sm p" : "btn sm"}>
      {children}
    </button>
  );
}

export type Tone = "green" | "amber" | "slate" | "red" | "grey";
const TONES: Record<Tone, string> = { green: "ok", amber: "warn", slate: "inf", red: "bad", grey: "gr" };
export function Badge({ tone = "slate", children, className = "" }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <span className={`pill ${TONES[tone]} ${className}`}>{children}</span>;
}

export interface Ref {
  prefix: string;
  token: string;
  suffix?: string;
}

/** A document number: the shared ID component (build pack §4). */
export function DocRef({ value, className = "" }: { value?: Ref | null; className?: string; mono?: boolean }) {
  if (!value || !value.token) return <span className={className}>—</span>;
  return <Oid prefix={value.prefix} core={value.token} suffix={value.suffix} className={className} />;
}

/** Heading ID: "TRI-FE4578 · Ibiza → Geneva". */
export function HeadingRef({ value }: { value?: Ref | null }) {
  if (!value) return null;
  return <Oid prefix={value.prefix} core={value.token} suffix={value.suffix} />;
}

export const refText = (r?: Ref | null) => (r ? `${r.prefix ? `${r.prefix}-` : ""}${r.token}${r.suffix || ""}` : "");

const SYMBOL: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", CHF: "CHF" };
export const money = (n: number | null | undefined, currency = "EUR", decimals = 0) =>
  n === null || n === undefined
    ? "—"
    : `${SYMBOL[currency] || currency} ${Number(n).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

/** Loads data from the backend with loading / error state and auto-refreshes after Curator actions. */
export function useLoad<T>(fetcher: () => Promise<{ data: T } | any>, deps: React.DependencyList = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const hasLoaded = useRef(false);
  const inFlight = useRef(false);
  const reload = useCallback(async (silent = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!silent || !hasLoaded.current) setLoading(true);
    try {
      const res = await fetcher();
      if (alive.current) {
        hasLoaded.current = true;
        setData((res && res.data) as T);
        setError(null);
      }
    } catch (err: any) {
      if (alive.current && !hasLoaded.current) setError(err?.message || "Could not load. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      if (alive.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    alive.current = true;
    reload();
    const onRefresh = () => reload(true);
    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") reload(true);
    };
    window.addEventListener("curator-data-changed", onRefresh);
    window.addEventListener("curator-messages-changed", onRefresh);
    window.addEventListener("curator-tokens-changed", onRefresh);
    window.addEventListener("focus", onRefresh);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive.current = false;
      window.removeEventListener("curator-data-changed", onRefresh);
      window.removeEventListener("curator-messages-changed", onRefresh);
      window.removeEventListener("curator-tokens-changed", onRefresh);
      window.removeEventListener("focus", onRefresh);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function LoadState({ loading, error, onRetry }: { loading: boolean; error: string | null; onRetry?: () => void }) {
  if (error)
    return (
      <div className="card">
        {error}{" "}
        {onRetry && (
          <span className="link" onClick={onRetry}>
            Try again
          </span>
        )}
      </div>
    );
  if (loading) return <p className="mu">Loading…</p>;
  return null;
}

/** Tells the top bar to refresh the token balance. */
export const announceTokens = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("curator-tokens-changed"));
};

/** Opens a trip document (quote, contract, invoice, credit note, brief) in the document viewer. */
export function useOpenTripDocument() {
  const { openDocument } = useAviation();
  const [busy, setBusy] = useState<string | null>(null);
  const open = async (
    key: string,
    bookingId: string,
    docType: DocumentType,
    extra?: { invoice?: { number: string; amount: number }; creditNote?: any }
  ) => {
    setBusy(key);
    try {
      const res: any = await api.bookings.get(bookingId);
      let booking = normalizeBooking(res?.data || res);
      if (docType === "invoice" && extra?.invoice) booking = invoiceDocBooking(booking, extra.invoice);
      if (docType === "credit_note" && extra?.creditNote) booking = creditNoteDocBooking(booking, extra.creditNote);
      openDocument(booking, docType);
    } catch (err: any) {
      alert(err?.message || "The document could not be opened.");
    } finally {
      setBusy(null);
    }
  };
  return { open, busy };
}

export function Modal({ title, onClose, children, width = "max-w-lg" }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; width?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const max = ({ "max-w-sm": 400, "max-w-md": 460, "max-w-lg": 540, "max-w-xl": 620, "max-w-2xl": 700, "max-w-3xl": 800 } as Record<string, number>)[width] || 540;
  return (
    <div className="ds" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(15,26,38,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onMouseDown={onClose}>
      <div className="card" style={{ width: "100%", maxWidth: max, maxHeight: "90vh", overflowY: "auto", marginBottom: 0 }} onMouseDown={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * In-app confirmation (P2-4): replaces the browser's own confirm box, which some browsers block (the click
 * then did nothing). const [ask, confirmEl] = useConfirm(); if (!(await ask("…"))) return; and render {confirmEl}.
 */
export function useConfirm(): [(message: React.ReactNode, opts?: { title?: string; ok?: string; danger?: boolean }) => Promise<boolean>, React.ReactNode] {
  const [state, setState] = useState<{ message: React.ReactNode; title: string; ok: string; danger: boolean } | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const ask = useCallback((message: React.ReactNode, opts: { title?: string; ok?: string; danger?: boolean } = {}) => {
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setState({ message, title: opts.title || "Please confirm", ok: opts.ok || "Confirm", danger: Boolean(opts.danger) });
    });
  }, []);
  const close = (v: boolean) => {
    const r = resolver.current;
    resolver.current = null;
    setState(null);
    if (r) r(v);
  };
  const el = state ? (
    <Modal title={state.title} onClose={() => close(false)} width="max-w-md">
      <div style={{ fontSize: 15, lineHeight: 1.5 }}>{state.message}</div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
        <button type="button" className="btn" onClick={() => close(false)}>
          Cancel
        </button>
        <button type="button" className={state.danger ? "btn bad" : "btn p"} onClick={() => close(true)} autoFocus>
          {state.ok}
        </button>
      </div>
    </Modal>
  ) : null;
  return [ask, el];
}

/** Reads a file into a data URL (for proof of payment). */
export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("The file could not be read."));
    r.readAsDataURL(file);
  });
