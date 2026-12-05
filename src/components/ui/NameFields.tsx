"use client";

import React, { useEffect, useRef, useState } from "react";
import { joinName, splitFullName, type NameParts } from "@/lib/personName";

/**
 * First, middle and last name as three fields, wherever a person's full name is typed.
 * Works with a full-name string (value / onChange) and also hands back the parts, so forms that store only a
 * full name keep working while the parts are saved where the record has them.
 */
export default function NameFields({
  value,
  parts,
  onChange,
  inputClassName = "in",
  labelClassName = "f",
  required = true,
  disabled = false,
  labels = ["First name", "Middle name", "Last name"],
  placeholders,
  autoFocus = false,
  gridClassName,
  style
}: {
  /** The full name (when the form stores one string) */
  value?: string;
  /** The parts (when the form stores them); wins over value */
  parts?: Partial<NameParts>;
  onChange: (full: string, parts: NameParts) => void;
  inputClassName?: string;
  labelClassName?: string;
  required?: boolean;
  disabled?: boolean;
  labels?: [string, string, string];
  placeholders?: [string, string, string];
  autoFocus?: boolean;
  gridClassName?: string;
  style?: React.CSSProperties;
}) {
  const fromProps = (): NameParts =>
    parts && (parts.first || parts.middle || parts.last)
      ? { first: parts.first || "", middle: parts.middle || "", last: parts.last || "" }
      : splitFullName(value || "");
  const [p, setP] = useState<NameParts>(fromProps);
  const lastSent = useRef<string>(joinName(p));

  // Follow a new value from outside (e.g. a record opened for editing), not our own typing
  useEffect(() => {
    const incoming = parts && (parts.first || parts.middle || parts.last) ? joinName(parts) : String(value || "").replace(/\s+/g, " ").trim();
    if (incoming !== lastSent.current) {
      setP(fromProps());
      lastSent.current = incoming;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, parts?.first, parts?.middle, parts?.last]);

  const set = (k: keyof NameParts, v: string) => {
    const next = { ...p, [k]: v };
    setP(next);
    const full = joinName(next);
    lastSent.current = full;
    onChange(full, { first: next.first.trim(), middle: next.middle.trim(), last: next.last.trim() });
  };

  const ph = placeholders || ["", "optional", ""];
  return (
    <div className={gridClassName} style={gridClassName ? style : { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, ...style }}>
      {(["first", "middle", "last"] as const).map((k, i) => (
        <label key={k} style={{ display: "block", minWidth: 0 }}>
          <span className={labelClassName}>
            {labels[i]}
            {required && k !== "middle" ? " *" : ""}
          </span>
          <input
            className={inputClassName}
            value={p[k]}
            placeholder={ph[i]}
            disabled={disabled}
            required={required && k !== "middle"}
            autoFocus={autoFocus && k === "first"}
            autoComplete={k === "first" ? "given-name" : k === "middle" ? "additional-name" : "family-name"}
            onChange={(e) => set(k, e.target.value)}
          />
        </label>
      ))}
    </div>
  );
}
