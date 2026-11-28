"use client";

import React from "react";
import { toast } from "@/components/ui/Toaster";

/**
 * Reference IDs (build pack §4). Every reference is PREFIX-CORE-SUFFIX, e.g. QUO-FE1013-002 or INV-FE1013-002-1.
 * The core (two letters + four digits, here FE1013) is the searchable part and is shown at full size; the prefix
 * and suffix are one third smaller (67 %, never below 10 px, 70 % opacity). IBM Plex Mono, never wrapped.
 * Double-click copies the full ID. Styles: .oid / .oid-px / .oid-sx in tokens.css.
 */

export const ID_PREFIXES = ["REQ", "QUO", "CA", "TRI", "INV", "CN", "BS", "FB", "PO", "ACC"] as const;

export interface ParsedId {
  prefix: string; // "QUO" (no dash); "" when none
  core: string; // "FE1013"
  suffix: string; // "-002" or "-002-1"; "" when none
  full: string; // "QUO-FE1013-002"
}

/** Reads an ID, also the older spaced form "QUO - FE1013-002". Returns null for text that is not an ID. */
export function parseId(raw?: string | null): ParsedId | null {
  if (!raw) return null;
  const s = String(raw).trim().replace(/\s*-\s*/g, "-").replace(/\s+/g, "");
  const m = s.match(/^(?:([A-Za-z]{2,4})-)?([A-Za-z]{2}\d{3,6}|[A-Za-z0-9]+?)((?:-\d{1,3})*)$/);
  if (!m) return null;
  const prefix = (m[1] || "").toUpperCase();
  const core = m[2].toUpperCase();
  const suffix = m[3] || "";
  return { prefix, core, suffix, full: `${prefix ? `${prefix}-` : ""}${core}${suffix}` };
}

/** Build an ID from its parts (prefix may be given with or without its dash). */
export function joinId(prefix: string | undefined, core: string, suffix?: string): string {
  const p = String(prefix || "").replace(/-$/, "");
  const sx = suffix ? (String(suffix).startsWith("-") ? suffix : `-${suffix}`) : "";
  return `${p ? `${p}-` : ""}${core}${sx}`;
}

function copy(text: string) {
  try {
    navigator.clipboard?.writeText(text);
    toast(`${text} copied`, "success");
  } catch {
    /* copying is a convenience */
  }
}

export interface OidProps {
  /** The full ID as text ("QUO-FE1013-002") … */
  id?: string | null;
  /** … or its parts (as the Curator portal sends them) */
  prefix?: string;
  core?: string;
  suffix?: string;
  className?: string;
  /** Size of the whole ID against the surrounding text (1 = same size) */
  scale?: number;
  title?: string;
}

export default function Oid({ id, prefix, core, suffix, className = "", scale, title }: OidProps) {
  const parsed = core ? parseId(joinId(prefix, core, suffix)) : parseId(id);
  if (!parsed) {
    if (!id && !core) return <span className={className}>—</span>;
    return <span className={`oid ${className}`}>{id || core}</span>;
  }
  return (
    <span
      className={`oid ${className}`}
      style={scale ? { fontSize: `${scale}em` } : undefined}
      title={title || `${parsed.full} · double-click to copy`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        copy(parsed.full);
      }}
    >
      {parsed.prefix && <span className="oid-px">{parsed.prefix}-</span>}
      {parsed.core}
      {parsed.suffix && <span className="oid-sx">{parsed.suffix}</span>}
    </span>
  );
}

/**
 * The search rule of §4: upper-case and trim, drop a leading prefix and its dash, drop trailing -digit groups.
 * "quo-fe1013-002" → "FE1013"; "fe10" → "FE10". Returns "" when nothing searchable is left.
 */
export function coreOf(query: string): string {
  let q = String(query || "").trim().toUpperCase().replace(/\s*-\s*/g, "-");
  q = q.replace(new RegExp(`^(${ID_PREFIXES.join("|")})-`), "");
  q = q.replace(/(-\d+)+$/, "");
  return q;
}
