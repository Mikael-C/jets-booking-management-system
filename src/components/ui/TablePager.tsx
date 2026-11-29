"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Pagination for list pages. `resetKey` changes whenever a search, filter or sort changes, so the list goes
 * back to page 1; the page is also kept inside range when rows are added or removed.
 */
export function usePagedRows<T>(rows: T[], perPage: number, resetKey: string) {
  const [page, setPage] = useState(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setPage(1);
  }, [resetKey]);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const current = Math.min(page, pages);
  const pageRows = useMemo(() => rows.slice((current - 1) * perPage, current * perPage), [rows, current, perPage]);
  return { page: current, pages, pageRows, setPage, total: rows.length, perPage };
}

/** "1–20 of 64 · Prev 1 2 3 … Next". Hidden when everything fits on one page. */
export default function TablePager({
  page,
  pages,
  total,
  perPage,
  setPage,
  label = "rows",
  scrollToId
}: {
  page: number;
  pages: number;
  total: number;
  perPage: number;
  setPage: (p: number) => void;
  label?: string;
  /** Element brought back into view when the page changes (the table's card) */
  scrollToId?: string;
}) {
  if (total <= perPage) return null;
  const from = (page - 1) * perPage + 1;
  const to = Math.min(total, page * perPage);

  const go = (p: number) => {
    const next = Math.max(1, Math.min(pages, p));
    if (next === page) return;
    setPage(next);
    if (scrollToId && typeof document !== "undefined") {
      const el = document.getElementById(scrollToId);
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const nums: (number | "gap")[] = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== "gap") nums.push("gap");
  }
  return (
    <div className="s" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 6px", borderTop: "1px solid var(--line)" }}>
      <span>
        {from}–{to} of {total} {label}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <button type="button" className="btn sm" disabled={page <= 1} onClick={() => go(page - 1)}>
          Prev
        </button>
        {nums.map((n, i) =>
          n === "gap" ? (
            <span key={`gap-${i}`} className="mu" style={{ padding: "0 4px" }}>
              …
            </span>
          ) : (
            <button key={n} type="button" aria-current={n === page ? "page" : undefined} onClick={() => go(n)} className={n === page ? "btn sm p" : "btn sm"}>
              {n}
            </button>
          )
        )}
        <button type="button" className="btn sm" disabled={page >= pages} onClick={() => go(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
