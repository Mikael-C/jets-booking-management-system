"use client";

import React, { useEffect, useState } from "react";
import CuratorInboxPanel from "@/components/admin/CuratorInboxPanel";
import TeamThread from "./TeamThread";
import { useCurators } from "@/lib/useCurators";
import { Seg } from "@/components/ui/proto";

/** Desk · Inbox (prototype inbox): Curators (one conversation per Curator) and Team. */
export default function DeskInboxView() {
  const [tab, setTab] = useState<"curators" | "team">("curators");
  const dir = useCurators();
  useEffect(() => {
    if (typeof window !== "undefined" && /team/.test(window.location.hash)) setTab("team");
  }, []);
  return (
    <>
      <div className="ph">
        <h1>Inbox</h1>
        <div className="acts">
          <Seg
            value={tab}
            onChange={(k) => {
              setTab(k);
              try {
                window.history.replaceState(null, "", k === "team" ? "#team" : window.location.pathname);
              } catch {
                // address stays as it is
              }
            }}
            options={[
              { key: "curators", label: "Curators" },
              { key: "team", label: "Team" }
            ]}
          />
        </div>
      </div>
      {tab === "curators" ? (
        <CuratorInboxPanel
          channelHref={(email) => {
            const c = dir.find(email);
            return c ? `/curators/${c.id}` : null;
          }}
        />
      ) : (
        <TeamThread />
      )}
    </>
  );
}
