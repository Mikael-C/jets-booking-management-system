"use client";

import React from "react";
import { Booking, FlightLeg } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import { fbosFor } from "@/components/trip/tripTabUtils";
import Oid from "@/components/ui/Oid";
import {
  briefNo,
  tripToken,
  cityOf,
  clientParty,
  fmtDay,
  fmtStamp,
  legAircraft,
  legTiming,
  representative,
  aircraftPhotos,
  isFloatingFleet,
  FLOATING_FLEET_TEXT
} from "@/lib/documentData";
import { realFbo } from "./QuotationDoc";
import { DocPage, DocPhotos, GoldBox, MetaGrid, Ph, TitleBlock, useDocSettings } from "./docKit";

interface FlightBriefDocProps {
  booking: Booking;
}

const initialName = (full: string) => {
  const parts = String(full || "").trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(" ")}` : full;
};

function fboDetails(leg: FlightLeg, side: "departure" | "arrival") {
  const name = realFbo(leg, side);
  const h = side === "departure" ? leg.departureHandling : leg.arrivalHandling;
  const icao = side === "departure" ? leg.origin?.icao : leg.destination?.icao;
  const dir = name ? fbosFor(icao).find((f) => f.name.replace(/\s+FBO$/i, "") === name) : undefined;
  const contact = [h?.address || dir?.address, h?.phone || dir?.phone].filter(Boolean).join(", ");
  return { name, contact };
}

export default function FlightBriefDoc({ booking }: FlightBriefDocProps) {
  const settings = useDocSettings();
  const { users, bookings } = useAviation() as any;
  const company = settings.company;
  const party = clientParty(booking);
  const rep = representative(booking, users || [], company);
  const anyB: any = booking;

  const all = (booking.legs || []).filter((l) => !l.isCancelled);
  const chosenNums: number[] | undefined = !anyB.briefLegLabel && Array.isArray(booking.lastBriefLegs) && booking.lastBriefLegs.length ? booking.lastBriefLegs : undefined;
  const legs = chosenNums ? all.filter((l, i) => chosenNums.includes(l.legNumber || i + 1)) : all;
  const totalLegs = Number(anyB.briefTotalLegs) || (chosenNums ? all.length : Math.max(all.length, ...legs.map((l) => l.legNumber || 0)));
  const nums = legs.map((l, i) => l.legNumber || i + 1);
  const legsText =
    nums.length === totalLegs && totalLegs === 1
      ? "1 of 1"
      : `${nums.length === 1 ? nums[0] : `${nums.slice(0, -1).join(", ")} and ${nums[nums.length - 1]}`} of ${totalLegs}`;
  const footerLegs = nums.length === 1 ? `Leg ${nums[0]}` : nums.every((v, i) => i === 0 || v === nums[i - 1] + 1) ? `Legs ${nums[0]}–${nums[nums.length - 1]}` : `Legs ${nums.join(", ")}`;

  const names: { name: string; lead: boolean }[] = [];
  legs.forEach((l) =>
    (l.passengers || []).forEach((p) => {
      const n = String(p.fullName || "").trim();
      if (n && !names.some((x) => x.name === n)) names.push({ name: n, lead: Boolean(p.isLeadPassenger) });
    })
  );
  const pax = names.length || Math.max(0, ...legs.map((l) => l.paxCount || 0));
  const number = briefNo(booking);
  const parts = number.split("-");
  const tripId = parts[1] && parts[2] ? `TRI-${parts[1]}-${parts[2]}` : "";

  const curator = String(anyB.agentName || "").trim();
  const linkOf = (x: any): string => {
    const l = x && x.clientLink;
    if (!l || !l.token || l.revokedAt || !l.sharedAt) return "";
    if (l.expiresAt && new Date(l.expiresAt).getTime() < Date.now()) return "";
    const origin = l.origin || (typeof window !== "undefined" ? window.location.origin : "");
    return String(l.url || (origin ? `${origin}/t/${l.token}` : ""));
  };
  const siblings = ((bookings || []) as any[])
    .filter((x) => x && x !== booking && tripToken(x) === tripToken(booking))
    .sort((x, y) => (Number(y.quoteVersion) || 1) - (Number(x.quoteVersion) || 1));
  const liveUrl = [booking, ...siblings].map(linkOf).find(Boolean) || "";
  const live = liveUrl.replace(/^https?:\/\//, "");
  const svcByLeg = (n: number) =>
    (booking.tripServices || [])
      .filter((sv: any) => sv && sv.status !== "cancelled" && Number(sv.legNumber) === n)
      .map((sv: any) => {
        const base = sv.title || ({ limousine: "Ground transfer", helicopter: "Helicopter transfer", catering: "Catering" } as any)[sv.type] || "Service";
        return sv.location ? `${base} · ${sv.location}` : base;
      });

  return (
    <div className="flight-brief-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · ${footerLegs}`} page={1} pages={1}>
        <TitleBlock title="Flight brief" id={number} extra={<div className="text-[11px] font-medium text-[#4A5566]">For the client and the Curator</div>} meta={[]} />

        <div className="mb-3">
          <DocPhotos photos={aircraftPhotos(booking)} height={92} />
          {isFloatingFleet(booking) && <div className="text-[11.5px] text-[#4A5566] mt-[6px]">{FLOATING_FLEET_TEXT}</div>}
        </div>

        <MetaGrid
          items={[
            {
              label: "Trip",
              value: (
                <>
                  {tripId ? <Oid id={tripId} className="oid-print" /> : "—"} · legs {legsText}
                </>
              )
            },
            { label: "Client", value: `${party.name}${pax ? ` · ${pax} pax` : ""}` },
            { label: "Issued", value: fmtStamp(booking.lastBriefIssuedAt || new Date()).replace(", ", " · ") },
            { label: "24/7 desk", value: [company.phone24_7, company.email].filter(Boolean).join(" · ") || <Ph label="24/7 number" /> },
            { label: curator ? "Your Curator" : "Your contact", value: curator || (rep.name ? initialName(rep.name) : "—") },
            {
              label: "Live status",
              value: live ? (
                <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="text-[#1E2D44] underline decoration-[#B6924F] break-all font-medium">
                  {live}
                </a>
              ) : (
                "shared by the desk or your Curator"
              )
            }
          ]}
        />

        <GoldBox>
          <b>Please be at the terminal 30 minutes before departure.</b> Bring the passport used for the booking.
        </GoldBox>

        {legs.map((leg, i) => {
          const idx = all.indexOf(leg);
          const ac = legAircraft(booking, leg, idx >= 0 ? idx : i);
          const t = legTiming(leg, ac as any);
          const dep = fboDetails(leg, "departure");
          const crew = leg.crew || [];
          const byRole = (r: string) => crew.find((c) => c.role === r && c.name)?.name || "";
          const n = leg.legNumber || idx + 1;
          const legNames = (leg.passengers || []).map((p) => String(p.fullName || "").replace(/\s*\(lead\)\s*$/i, "").trim()).filter(Boolean);
          const booked = Math.max(Number(leg.paxCount) || 0, legNames.length);
          const tbc = Math.max(0, booked - legNames.length);
          const lp: any = (leg as any).pets;
          const pets = lp && (lp.hasPets || Number(lp.petCount) > 0) ? Math.max(1, Number(lp.petCount) || 0) : 0;
          const onArrival = svcByLeg(n);

          return (
            <div key={`${n}-${i}`} className="doc-leg">
              <div className="flex justify-between items-baseline">
                <b className="text-[13.5px] text-[#1E2D44]">
                  Leg {n} · {cityOf(leg.origin) || leg.origin?.icao} → {cityOf(leg.destination) || leg.destination?.icao}
                </b>
                <span className="text-[12.5px] font-medium text-[#4A5566]">{fmtDay(leg.flightDate, true)}</span>
              </div>
              <div className="grid grid-cols-2 gap-4 mt-[8px]">
                <div>
                  <div className="text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#4A5566]">Departure · local time</div>
                  <div className="text-[24px] font-bold text-[#1E2D44] leading-tight mt-[2px]">{t.dep || "—"}</div>
                  <div className="text-[11.5px] text-[#4A5566] mt-[2px]">
                    Estimated arrival {t.arr || "—"}
                    {t.dayOffset > 0 ? ` (+${t.dayOffset} day)` : ""} local time
                  </div>
                </div>
                <div className="text-[11.5px] leading-[1.5]">
                  <div className="text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#4A5566]">Terminal</div>
                  {dep.name || "General aviation terminal"}, {cityOf(leg.origin)} ({leg.origin?.icao})
                  <br />
                  <Ph value={dep.contact} label="address and phone from the airport file" />
                  <br />
                  <span className="text-[#4A5566] font-semibold">Aircraft</span> {ac.name || <Ph label="aircraft" />} ·{" "}
                  <Ph value={ac.registration} label="registration" />
                  <br />
                  <span className="text-[#4A5566] font-semibold">Crew</span> Captain <Ph value={byRole("CMDR")} label="name" /> · First officer{" "}
                  <Ph value={byRole("F/O")} label="name" /> · Cabin host <Ph value={byRole("Cabin Attendant")} label="name" />
                </div>
              </div>
              <div className="text-[11.5px] mt-[8px] pt-[6px] border-t border-[#EFE9DF]">
                <span className="text-[#4A5566] font-semibold">Passengers ({booked})</span>{" "}
                {[...legNames, ...Array.from({ length: tbc }, () => "name to follow")].join(" · ") || "—"}
                {pets ? (
                  <>
                    {" "}
                    · <span className="text-[#4A5566] font-semibold">Pet{pets > 1 ? "s" : ""}</span> {lp.details || lp.petType || pets}
                  </>
                ) : null}
                {onArrival.length ? (
                  <>
                    <br />
                    <span className="text-[#4A5566] font-semibold">On arrival</span> {onArrival.join(" · ")}
                  </>
                ) : null}
              </div>
            </div>
          );
        })}

        <div className="text-[11.5px] text-[#4A5566] mt-2">
          No passport data is printed on the brief. The operating carrier receives the full manifest separately.
        </div>
      </DocPage>
    </div>
  );
}
