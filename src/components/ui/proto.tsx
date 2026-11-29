"use client";

import React from "react";

/**
 * Small pieces that render the approved prototype's markup (classes in src/app/ui.css, scoped to .ds).
 * Screens use these so every list, pill and reference looks the same as the prototype.
 */

/** A reference like TRI-<b>FE4578</b><small>-006</small>. Accepts "TRI-FE4578-006" or parts. */
export function Ref({ value, prefix, token, ver, extra, className = "m", style }: { value?: string; prefix?: string; token?: string; ver?: string; extra?: string; className?: string; style?: React.CSSProperties }) {
  let p = prefix || "";
  let t = token || "";
  let v = ver || "";
  let x = extra || "";
  if (value && !token) {
    const m = String(value).match(/^([A-Z]{2,4})-([A-Z0-9]+)(?:-(\d{1,3}))?(?:-(\d{1,3}))?$/i);
    if (m) {
      p = m[1].toUpperCase();
      t = m[2].toUpperCase();
      v = m[3] || "";
      x = m[4] || "";
    } else {
      return (
        <span className={className} style={style}>
          {value}
        </span>
      );
    }
  }
  return (
    <span className={className} style={style}>
      {p ? `${p}-` : ""}
      <b>{t}</b>
      {v ? (
        <small>
          -{v}
          {x ? `-${x}` : ""}
        </small>
      ) : null}
    </span>
  );
}

export type Tone = "ok" | "warn" | "bad" | "inf" | "gr" | "gold" | "";

export function Pill({ tone = "gr", children, style }: { tone?: Tone; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <span className={`pill ${tone}`} style={style}>
      {children}
    </span>
  );
}

/** Two- or more-way switch (prototype .seg). */
export function Seg<T extends string>({ value, options, onChange, style }: { value: T; options: { key: T; label: string }[]; onChange: (k: T) => void; style?: React.CSSProperties }) {
  return (
    <div className="seg" style={{ borderColor: "var(--line)", ...style }}>
      {options.map((o) => (
        <button key={o.key} type="button" className={o.key === value ? "on" : ""} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Page header (prototype .ph): title on the left, actions on the right. */
export function PageHead({ title, sub, children }: { title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="ph">
      <div>
        {typeof title === "string" ? <h1>{title}</h1> : title}
        {sub ? <div className="s">{sub}</div> : null}
      </div>
      {children ? <div className="acts">{children}</div> : null}
    </div>
  );
}

/** A label / value row inside a card. */
export function KV({ k, children }: { k: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="row">
      <span className="s">{k}</span>
      <span style={{ textAlign: "right" }}>{children}</span>
    </div>
  );
}

export const eur = (n: number, currency = "EUR") => {
  const sym = currency === "EUR" || !currency ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : `${currency}`;
  return `${sym} ${Number(n || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** Prototype tone for a badge variant used by the backend (slate, green, amber, rose, blue, sky, gold). */
export const toneOf = (variant?: string): Tone => {
  const v = String(variant || "").toLowerCase();
  if (["green", "ok", "emerald"].includes(v)) return "ok";
  if (["amber", "warn", "orange", "yellow"].includes(v)) return "warn";
  if (["rose", "red", "bad"].includes(v)) return "bad";
  if (["blue", "sky", "inf", "indigo"].includes(v)) return "inf";
  if (["gold"].includes(v)) return "gold";
  return "gr";
};

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="s">{children}</p>;
}

/** Loading line in the prototype's quiet style. */
export function Loading({ text = "Loading…" }: { text?: string }) {
  return (
    <p className="mu" aria-busy="true">
      {text}
    </p>
  );
}

/** Pages opened from a Curator channel carry the Curator, so they show the slim channel bar (prototype .chan). */
export const inChannel = (href: string, curatorId?: string) => {
  if (!curatorId || !/^\/(requests|quotes|trips|bookings)\//.test(href)) return href;
  const [path, hash] = href.split("#");
  return `${path}${path.includes("?") ? "&" : "?"}via=${encodeURIComponent(curatorId)}${hash ? `#${hash}` : ""}`;
};

/** "More" button with a small menu of secondary actions (prototype header). */
export function MoreMenu({ items, label = "More" }: { items: { label: string; onClick: () => void; danger?: boolean; hidden?: boolean }[]; label?: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const shown = items.filter((i) => !i.hidden);
  if (!shown.length) return null;
  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block" }}>
      <button type="button" className="btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {label}
      </button>
      {open && (
        <div className="card" style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", zIndex: 40, minWidth: 220, padding: 6, marginBottom: 0, boxShadow: "0 12px 30px -10px rgba(15,26,38,.25)" }}>
          {shown.map((i) => (
            <button
              key={i.label}
              type="button"
              className="btn ghost"
              style={{ display: "block", width: "100%", textAlign: "left", border: 0, color: i.danger ? "var(--red)" : undefined }}
              onClick={() => {
                setOpen(false);
                i.onClick();
              }}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export type ThreadMsg = { id?: string; mine: boolean; tag?: string; text: string; who: string; at?: string };

/** A conversation in bubbles with a one-line composer (prototype thread()). */
export function Thread({ messages, onSend, tag, placeholder, note }: { messages: ThreadMsg[]; onSend: (text: string) => Promise<void> | void; tag?: string; placeholder?: string; note?: React.ReactNode }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const send = async () => {
    const v = text.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      await onSend(v);
      setText("");
    } catch {
      // the sender shows the error; the text stays so it can be sent again
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div>
        {messages.length ? (
          messages.map((m, i) => (
            <div key={m.id || i} className={`bub ${m.mine ? "mine" : "them"}`}>
              {m.tag ? <span className="tag">{m.tag}</span> : null}
              {m.text}
              <div className="mu" style={{ marginTop: 3 }}>
                {m.who}
                {m.at ? ` · ${m.at}` : ""}
              </div>
            </div>
          ))
        ) : (
          <p className="s">No messages yet.</p>
        )}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <input
          className="in"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder={placeholder || `Write a message${tag ? ` · tagged ${tag}` : ""}`}
        />
        <button type="button" className="btn p" onClick={send} disabled={busy || !text.trim()}>
          Send
        </button>
      </div>
      {note ? (
        <div className="mu" style={{ marginTop: 6 }}>
          {note}
        </div>
      ) : null}
    </>
  );
}
