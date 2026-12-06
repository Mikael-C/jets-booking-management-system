"use client";

import React, { useEffect, useRef, useState } from "react";
import { normalizeNationality, searchNationalities } from "@/lib/nationalities";

/**
 * Nationality dropdown with search: type a nationality, a country or its code ("NG"), pick from the list.
 * Only nationalities from the list are saved; anything else goes back to the last saved value.
 * onChange fires once a value is picked (not on every key), so callers can save on it.
 */
export default function NationalitySelect({
  value,
  onChange,
  className = "in",
  placeholder = "Search nationality",
  disabled,
  style,
  id
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  style?: React.CSSProperties;
  id?: string;
}) {
  const [text, setText] = useState(value || "");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) setText(value || "");
  }, [value, open]);

  const typed = text.trim() !== String(value || "").trim();
  const list = searchNationalities(open && typed ? text : "", open && typed ? 12 : 250);

  const pick = (n: string) => {
    setText(n);
    setOpen(false);
    if (n !== value) onChange(n);
  };
  const settle = () => {
    setOpen(false);
    const t = text.trim();
    if (!t) {
      if (value) onChange("");
      return;
    }
    const n = normalizeNationality(t);
    if (n) {
      setText(n);
      if (n !== value) onChange(n);
    } else {
      // Not a nationality from the list: keep what was saved
      setText(value || "");
    }
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) settle();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, text, value]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`);
    if (el && listRef.current) {
      const top = el.offsetTop;
      const box = listRef.current;
      if (top < box.scrollTop) box.scrollTop = top;
      else if (top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + el.offsetHeight - box.clientHeight;
    }
  }, [hi]);

  return (
    <div ref={wrap} style={{ position: "relative" }}>
      <input
        id={id}
        className={className}
        style={{ paddingRight: 26, ...style }}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        onFocus={() => {
          setOpen(true);
          setHi(0);
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setHi((h) => Math.min(h + 1, list.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && list[hi] && (typed || !value)) pick(list[hi].n);
            else settle();
          } else if (e.key === "Escape") {
            setText(value || "");
            setOpen(false);
          } else if (e.key === "Tab") {
            if (open && typed && list[hi]) pick(list[hi].n);
            else settle();
          }
        }}
      />
      <span
        aria-hidden
        onMouseDown={(e) => {
          e.preventDefault();
          if (!disabled) setOpen((o) => !o);
        }}
        style={{ position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)", fontSize: 10, color: "#8a94a0", cursor: "pointer" }}
      >
        ▾
      </span>
      {open && !disabled && (
        <div
          ref={listRef}
          role="listbox"
          style={{
            position: "absolute",
            zIndex: 60,
            left: 0,
            right: 0,
            top: "calc(100% + 4px)",
            maxHeight: 240,
            overflowY: "auto",
            background: "#fff",
            border: "1px solid #dfe3e8",
            borderRadius: 8,
            boxShadow: "0 8px 24px rgba(15,26,38,.12)",
            minWidth: 200
          }}
        >
          {list.length === 0 && <div style={{ padding: "8px 10px", fontSize: 12, color: "#8a94a0" }}>No nationality matches “{text}”.</div>}
          {list.map((x, i) => (
            <div
              key={x.iso}
              data-i={i}
              role="option"
              aria-selected={x.n === value}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(x.n);
              }}
              onMouseEnter={() => setHi(i)}
              style={{
                padding: "7px 10px",
                fontSize: 13,
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
                background: i === hi ? "#f1f4f7" : x.n === value ? "#f8faf8" : "#fff",
                color: "#1b2733"
              }}
            >
              <span>{x.n}</span>
              <span style={{ color: "#8a94a0", fontSize: 12 }}>{x.c}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
