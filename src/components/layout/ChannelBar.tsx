"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api, type CuratorChannel } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";

/**
 * Slim Curator channel bar (prototype .chan): a request, quote or trip opened from a Curator channel keeps the
 * channel around it: ← Curator, tier and city, what is waiting, and Message.
 * The channel is carried as ?via=<curatorId> and remembered for the record (so trip tabs keep it).
 */

const KEY = "orbelo.channel.";

// "/trips/AB123/itinerary" → "/trips/AB123"; "/quotes/xyz" → "/quotes/xyz"
const recordOf = (path: string) => {
  const m = path.match(/^\/(requests|quotes|trips|bookings)\/([^/?#]+)/);
  return m ? `/${m[1]}/${m[2]}` : "";
};

const LABEL: Record<string, [string, string]> = {
  requests: ["Requests", "requests"],
  quotes: ["Quotes", "quotes"],
  trips: ["Trips", "trips"],
  bookings: ["Trips", "trips"]
};

export default function ChannelBar({ onCrumb }: { onCrumb: (node: React.ReactNode | null) => void }) {
  const pathname = usePathname() || "";
  const { setActiveNav } = useAviation();
  const [curatorId, setCuratorId] = useState<string>("");
  const [data, setData] = useState<CuratorChannel | null>(null);
  const record = recordOf(pathname);

  useEffect(() => {
    if (!record) {
      setCuratorId("");
      return;
    }
    let via = "";
    try {
      via = new URLSearchParams(window.location.search).get("via") || "";
      if (via) window.sessionStorage.setItem(KEY + record, via);
      else via = window.sessionStorage.getItem(KEY + record) || "";
    } catch {
      // private mode: the bar shows only while ?via is in the address
    }
    setCuratorId(via);
  }, [record, pathname]);

  useEffect(() => {
    if (!curatorId) {
      setData(null);
      return;
    }
    let alive = true;
    api.curators
      .get(curatorId)
      .then((res) => alive && setData(res?.data || null))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [curatorId]);

  const kind = record.split("/")[1] || "";
  const [label, tab] = LABEL[kind] || ["", "waiting"];
  const c = data?.curator;

  useEffect(() => {
    if (!c) return;
    setActiveNav("curators");
    onCrumb(
      <>
        <Link href="/">Home</Link> / <Link href="/curators">Curators</Link> / <Link href={`/curators/${c.id}`}>{c.name}</Link> / {label}
      </>
    );
    return () => onCrumb(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.id, label]);

  if (!record || !c || !data) return null;
  const initials = c.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

  return (
    <div className="chan">
      <Link className="link" href={`/curators/${c.id}#${tab}`}>
        ← {c.name}
      </Link>
      <div className="av" style={{ width: 28, height: 28, fontSize: 11 }}>
        {initials}
      </div>
      <span className="s">{[`${c.tier} Curator`, c.city].filter(Boolean).join(" · ")}</span>
      <span className="mu" style={{ marginLeft: "auto" }}>
        {data.waiting.length} waiting · {label}
      </span>
      <Link className="btn sm" href={`/curators/${c.id}#messages`}>
        Message {c.name.split(" ")[0]}
      </Link>
    </div>
  );
}

/** The Curator channel the current record was opened from ("" when opened from a list). */
export function useChannelId() {
  const pathname = usePathname() || "";
  const record = recordOf(pathname);
  const [id, setId] = useState("");
  useEffect(() => {
    if (!record) return setId("");
    try {
      setId(new URLSearchParams(window.location.search).get("via") || window.sessionStorage.getItem(KEY + record) || "");
    } catch {
      setId("");
    }
  }, [record, pathname]);
  return id;
}
