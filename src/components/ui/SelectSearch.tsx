"use client";

/**
 * Searchable dropdowns everywhere (client change, 4 Dec): any single <select> with 6 or more choices opens a
 * list with a search box instead of the browser's own list. The pick is written back to the <select> and a
 * normal "change" event fires, so every page keeps its own onChange logic. Add data-plain to a <select> to opt out.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Opt = { value: string; label: string; disabled: boolean; group: string };
const MIN_OPTIONS = 6;

function optionsOf(sel: HTMLSelectElement): Opt[] {
  return Array.from(sel.options).map((o) => ({
    value: o.value,
    label: (o.label || o.text || "").trim(),
    disabled: o.disabled,
    group: o.parentElement && o.parentElement.tagName === "OPTGROUP" ? (o.parentElement as HTMLOptGroupElement).label : ""
  }));
}

function pick(sel: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (setter) setter.call(sel, value);
  else sel.value = value;
  sel.dispatchEvent(new Event("input", { bubbles: true }));
  sel.dispatchEvent(new Event("change", { bubbles: true }));
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

export default function SelectSearch() {
  const [sel, setSel] = useState<HTMLSelectElement | null>(null);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; up: boolean } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback((refocus = true) => {
    setSel((cur) => {
      if (cur && refocus) cur.focus({ preventScroll: true });
      return null;
    });
    setQ("");
  }, []);

  const place = useCallback((s: HTMLSelectElement) => {
    const r = s.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 220 && above > below;
    const width = Math.min(Math.max(r.width, 240), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos({ left, top: up ? r.top - 4 : r.bottom + 4, width, maxH: Math.min(340, Math.max(160, up ? above : below)), up });
  }, []);

  // Open on a mouse press on a select with enough choices
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.tagName !== "SELECT") return;
      const s = t as HTMLSelectElement;
      if (s.multiple || s.disabled || s.size > 1 || s.hasAttribute("data-plain")) return;
      if (!s.hasAttribute("data-search") && s.options.length < MIN_OPTIONS) return;
      if (s.options.length === 0) return;
      if (e.button !== 0) return;
      e.preventDefault();
      s.focus({ preventScroll: true });
      setQ("");
      setSel(s);
      place(s);
    };
    // Keyboard: Alt+↓ or F4 opens the searchable list too; typing letters keeps the browser's own jump
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.tagName !== "SELECT") return;
      const s = t as HTMLSelectElement;
      if (s.multiple || s.disabled || s.hasAttribute("data-plain")) return;
      if (!s.hasAttribute("data-search") && s.options.length < MIN_OPTIONS) return;
      if (s.options.length === 0) return;
      if ((e.altKey && e.key === "ArrowDown") || e.key === "F4") {
        e.preventDefault();
        setQ("");
        setSel(s);
        place(s);
      }
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [place]);

  const all = useMemo(() => (sel ? optionsOf(sel) : []), [sel]);
  const shown = useMemo(() => {
    const n = norm(q.trim());
    return n ? all.filter((o) => norm(`${o.label} ${o.group} ${o.value}`).includes(n)) : all;
  }, [all, q]);

  // Start on the current choice
  useEffect(() => {
    if (!sel) return;
    const k = shown.findIndex((o) => o.value === sel.value);
    setHi(k >= 0 ? k : Math.max(0, shown.findIndex((o) => !o.disabled)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, q]);

  // Close on outside click, scroll of the page or resize
  useEffect(() => {
    if (!sel) return;
    const out = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node) && e.target !== sel) close(false);
    };
    const reflow = (e: Event) => {
      if (boxRef.current && e.target instanceof Node && boxRef.current.contains(e.target)) return;
      close(false);
    };
    document.addEventListener("mousedown", out);
    window.addEventListener("resize", reflow);
    window.addEventListener("scroll", reflow, true);
    return () => {
      document.removeEventListener("mousedown", out);
      window.removeEventListener("resize", reflow);
      window.removeEventListener("scroll", reflow, true);
    };
  }, [sel, close]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-i="${hi}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  if (!sel || !pos || typeof document === "undefined") return null;

  const choose = (o: Opt) => {
    if (o.disabled) return;
    const s = sel;
    close();
    if (s.value !== o.value) pick(s, o.value);
  };
  const move = (d: number) => {
    if (!shown.length) return;
    let k = hi;
    for (let n = 0; n < shown.length; n++) {
      k = (k + d + shown.length) % shown.length;
      if (!shown[k].disabled) break;
    }
    setHi(k);
  };

  let lastGroup = "";
  // Mounted once at the end of <body> (root layout), so a fixed box needs no portal
  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label="Choose an option"
      style={{
        position: "fixed",
        left: pos.left,
        top: pos.up ? undefined : pos.top,
        bottom: pos.up ? window.innerHeight - pos.top : undefined,
        width: pos.width,
        zIndex: 1000,
        background: "#fff",
        border: "1px solid #d5dae0",
        borderRadius: 10,
        boxShadow: "0 12px 32px rgba(15,26,38,.16)",
        display: "flex",
        flexDirection: pos.up ? "column-reverse" : "column",
        fontFamily: "inherit",
        fontSize: 14,
        color: "#16202b"
      }}
    >
      <div style={{ padding: 6, borderBottom: pos.up ? undefined : "1px solid #eef0f2", borderTop: pos.up ? "1px solid #eef0f2" : undefined }}>
        <input
          autoFocus
          value={q}
          placeholder="Search…"
          aria-label="Search the options"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              move(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              move(-1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (shown[hi]) choose(shown[hi]);
            } else if (e.key === "Escape" || e.key === "Tab") {
              e.preventDefault();
              close();
            }
          }}
          style={{ width: "100%", border: "1px solid #c9ced4", borderRadius: 8, padding: "7px 10px", font: "inherit", fontSize: 14, outline: "none", boxSizing: "border-box" }}
        />
      </div>
      <div ref={listRef} role="listbox" style={{ maxHeight: pos.maxH - 52, overflowY: "auto", padding: 4 }}>
        {shown.length === 0 && <div style={{ padding: "8px 10px", color: "#7a838d" }}>No match for “{q}”</div>}
        {shown.map((o, k) => {
          const head = o.group && o.group !== lastGroup ? o.group : "";
          lastGroup = o.group;
          const on = sel.value === o.value;
          return (
            <React.Fragment key={`${o.value}-${k}`}>
              {head && <div style={{ padding: "6px 10px 2px", fontSize: 11, letterSpacing: ".06em", textTransform: "uppercase", color: "#7a838d" }}>{head}</div>}
              <div
                data-i={k}
                role="option"
                aria-selected={on}
                aria-disabled={o.disabled}
                onMouseEnter={() => !o.disabled && setHi(k)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
                style={{
                  padding: "7px 10px",
                  borderRadius: 6,
                  cursor: o.disabled ? "default" : "pointer",
                  background: k === hi && !o.disabled ? "#eef1f4" : "transparent",
                  color: o.disabled ? "#a3aab2" : undefined,
                  fontWeight: on ? 600 : 400,
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 8
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{o.label || "—"}</span>
                {on && <span aria-hidden>✓</span>}
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
