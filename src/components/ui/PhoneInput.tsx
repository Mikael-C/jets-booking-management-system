"use client";

import React, { useEffect, useRef, useState } from "react";
import { DIAL_CODES, joinPhone, splitPhone } from "@/lib/dialCodes";

/**
 * Phone number with its country calling code: the code is chosen from every country (nothing chosen by default)
 * and the number typed beside it. onChange gives the stored form "+41 79 123 45 67".
 */
export default function PhoneInput({ value, onChange, className = "in" }: { value: string; onChange: (full: string) => void; className?: string }) {
  const [iso, setIso] = useState(() => splitPhone(value).iso);
  const [num, setNum] = useState(() => splitPhone(value).number);
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      const p = splitPhone(value);
      setIso(p.iso);
      setNum(p.number);
    }
  }, [value]);
  const push = (nextIso: string, nextNum: string) => {
    const full = joinPhone(nextIso, nextNum);
    last.current = full;
    onChange(full);
  };
  return (
    <div>
      <div style={{ display: "flex", gap: 8 }}>
        <select
          className={className}
          value={iso}
          onChange={(e) => {
            setIso(e.target.value);
            push(e.target.value, num);
          }}
          style={{ width: 128, flex: "0 0 128px" }}
          aria-label="Country code"
        >
          <option value="">Code</option>
          {DIAL_CODES.map((d) => (
            <option key={d.iso} value={d.iso}>
              +{d.dial} {d.country}
            </option>
          ))}
        </select>
        <input
          className={className}
          value={num}
          inputMode="tel"
          placeholder="Phone number"
          onChange={(e) => {
            setNum(e.target.value);
            push(iso, e.target.value);
          }}
          style={{ flex: 1, minWidth: 0 }}
        />
      </div>
      {num.trim() && !iso && !num.trim().startsWith("+") ? <div className="mu" style={{ marginTop: 4 }}>Choose the country code.</div> : null}
    </div>
  );
}
