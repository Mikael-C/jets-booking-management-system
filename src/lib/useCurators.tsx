"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { api, type CuratorRow } from "@/lib/api";

/**
 * The Curators the signed-in desk user can see, keyed by email (for the Curator column on lists:
 * name links to the channel, tier beside it). Loaded once per page load and shared.
 */
let cache: Promise<CuratorRow[]> | null = null;
const load = () => {
  if (!cache) {
    cache = api.curators
      .list()
      .then((r) => r?.data || [])
      .catch(() => {
        cache = null;
        return [];
      });
  }
  return cache;
};

export function useCurators() {
  const [rows, setRows] = useState<CuratorRow[]>([]);
  useEffect(() => {
    let alive = true;
    load().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, []);
  const byEmail = React.useMemo(() => new Map(rows.map((c) => [String(c.email || "").toLowerCase(), c])), [rows]);
  const byName = React.useMemo(() => new Map(rows.map((c) => [String(c.name || "").toLowerCase(), c])), [rows]);
  const find = React.useCallback(
    (email?: string, name?: string) => byEmail.get(String(email || "").toLowerCase()) || byName.get(String(name || "").toLowerCase()) || null,
    [byEmail, byName]
  );
  return { rows, find };
}

/** Curator cell: name (opens the channel) and tier; "Direct client" when there is no Curator. */
export function CuratorCell({ email, name, find }: { email?: string; name?: string; find: ReturnType<typeof useCurators>["find"] }) {
  const c = find(email, name);
  if (!c && !name) return <span className="mu">Direct client</span>;
  if (!c) return <span>{name}</span>;
  return (
    <>
      <Link className="link" href={`/curators/${c.id}`} onClick={(e) => e.stopPropagation()}>
        {c.name}
      </Link>{" "}
      <span className="mu">{c.tier}</span>
    </>
  );
}
