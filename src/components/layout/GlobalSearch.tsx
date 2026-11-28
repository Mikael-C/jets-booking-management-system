"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import Oid, { coreOf } from "@/components/ui/Oid";

type Group = Awaited<ReturnType<typeof api.search>>["data"]["groups"][number];

const TYPE_LABEL: Record<string, string> = {
  request: "Request",
  quote: "Quote",
  agreement: "Agreement",
  trip: "Trip",
  invoice: "Invoice",
  credit_note: "Credit note"
};

/**
 * Search by reference (build pack §4). Typing "FE1013", "fe10" or "QUO-FE1013-002" finds every record of the
 * trip, grouped by its core. Enter on a full ID with a version opens that version directly.
 */
export default function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [groups, setGroups] = useState<Group[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    const core = coreOf(q);
    if (core.length < 2) {
      setGroups([]);
      setOpen(null);
      return;
    }
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(() => {
      api
        .search(q)
        .then((res) => {
          if (n !== seq.current) return;
          setGroups(res?.data?.groups || []);
          setOpen(res?.data?.open || null);
        })
        .catch(() => n === seq.current && setGroups([]))
        .finally(() => n === seq.current && setBusy(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setShow(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const go = (href: string) => {
    setShow(false);
    setQ("");
    router.push(href);
  };

  const first = groups[0]?.items[0];

  return (
    <div ref={box} className="relative w-full max-w-[320px]">
      <Search className="w-4 h-4 text-[#7a838d] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setShow(true);
        }}
        onFocus={() => setShow(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setShow(false);
          if (e.key === "Enter") {
            if (open) go(open);
            else if (first) go(first.href);
          }
        }}
        placeholder="Search IDs, e.g. FE1013"
        aria-label="Search by reference"
        className="w-full rounded-lg border border-[#e3e6ea] bg-white pl-8 pr-8 py-1.5 text-[14px] text-[#16202b] placeholder-[#7a838d] focus:outline-none focus:border-[#16202b]"
      />
      {busy && <Loader2 className="w-4 h-4 text-[#7a838d] absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin" />}
      {show && coreOf(q).length >= 2 && (
        <div className="absolute right-0 mt-1 w-[420px] max-h-[60vh] overflow-auto rounded-xl border border-[#e3e6ea] bg-white shadow-lg z-40 p-2">
          {!busy && groups.length === 0 && <p className="text-[14px] text-[#4d5763] px-2 py-2">Nothing found for {coreOf(q)}.</p>}
          {groups.map((g) => (
            <div key={g.core} className="py-1">
              <div className="px-2 pb-1 text-[12px] text-[#7a838d]">
                <span className="oid">{g.core}</span>
                {g.exact ? "" : " · starts with " + coreOf(q)}
              </div>
              {g.items.map((it) => (
                <button
                  key={it.ref}
                  type="button"
                  onClick={() => go(it.href)}
                  className="w-full flex items-center justify-between gap-3 px-2 py-1.5 rounded-lg text-left hover:bg-[#f6f7f9]"
                >
                  <span className="flex items-baseline gap-2 min-w-0">
                    <Oid id={it.ref} className="text-[14px]" />
                    <span className="text-[12px] text-[#7a838d] truncate">{it.label}</span>
                  </span>
                  <span className="text-[12px] text-[#4d5763] whitespace-nowrap">{TYPE_LABEL[it.type] || it.type}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
