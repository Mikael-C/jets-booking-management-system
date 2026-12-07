"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import { legPassengerView, legInfo } from "@/lib/legPassengers";
import { fmtDate, fmtStamp, legAircraft, tripToken, versionOf, pad3, legTiming } from "@/lib/documentData";
import { Box, DocPage, Section, TitleBlock, mono, thCls, useDocSettings } from "./docKit";

/**
 * Passenger manifest MF-{trip}-{nnn} (client change 12): for the operator only. One table per leg with every
 * passenger's full details, then the pets and weapons on that leg. Unnamed seats print as empty rows.
 * Sent by a desk user from the trip's Documents tab once every leg is complete.
 */
export default function PassengerManifestDoc({ booking }: { booking: Booking }) {
  const { contacts } = useAviation() as any;
  const view = legPassengerView(booking.legs || [], contacts || []);
  const sends: any[] = Array.isArray((booking as any).manifestSends) ? (booking as any).manifestSends : [];
  // Follows the trip version (TRI-…-004 → MF-…-004)
  const number = `MF-${tripToken(booking)}-${pad3(Number(booking.quoteVersion) || 1)}`;
  void sends;
  const live = (booking.legs || []).filter((l) => l && !l.isCancelled);
  const td = "py-[6px] px-[6px] align-top border-b border-[#e3e6ea]";
  const { company } = useDocSettings();
  const last = sends[sends.length - 1] || null;
  const prevSend = sends.length > 1 ? sends[sends.length - 2] : null;
  const operatorNames = Array.from(new Set(((booking as any).legOperators || []).map((o: any) => String(o?.operatorName || o?.name || "")).filter(Boolean))).join(", ");
  const acName = live[0] ? legAircraft(booking, live[0] as any, 0).name : "";
  const services = (booking.tripServices || []).filter((sv: any) => sv && sv.status !== "cancelled");

  return (
    <div className="passenger-manifest-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · operator only · confidential`} page={1} pages={1}>
        <TitleBlock
          title="Passenger manifest"
          id={number}
          extra={<div className="text-[11px] text-[#7a838d]">Operating carrier only</div>}
          meta={[
            { label: "To", value: `${operatorNames || "Operating carrier"} · operations` },
            { label: "Trip", value: `TRI-${tripToken(booking)}-${versionOf(booking)}${acName ? ` · ${acName}` : ""}` },
            { label: "Sent", value: last ? `${fmtStamp(last.at).replace(", ", " · ")} · by ${last.by || "the desk"}` : "Not sent yet" },
            { label: "Supersedes", value: prevSend ? prevSend.number : "—" },
            { label: "Reply to", value: [company.email, company.phone24_7].filter(Boolean).join(" · ") || "the desk" },
            { label: "Data", value: "Use for this flight only · delete after the flight per C5" }
          ]}
        />
        <Box className="text-[10.5px]">
          <b>Confidential · personal data.</b> For the operating carrier and its handling agents only. Never sent to the client or the Curator.
        </Box>

        {view.legs.map((leg, li) => {
          const info = legInfo(view.legs, view.people, li);
          const ppl = view.people.filter((p) => p.legs[li]);
          const l: any = live[li] || {};
          const pets = l.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? l.pets : null;
          const weapons = l.weapons && l.weapons.onBoard ? l.weapons : null;
          return (
            <div key={li} className="mb-6 break-inside-avoid">
              <Section className="mb-1">
                Leg {li + 1} · {leg.from} → {leg.to} · {fmtDate(leg.date)}
                {leg.departs ? ` · departs ${leg.departs.slice(0, 5)} LT` : ""} · {leg.pax} passengers
              </Section>
              <table className="w-full border-collapse text-[11.5px]">
                <thead>
                  <tr>
                    <th className={`${thCls} w-[28px]`}>#</th>
                    <th className={thCls}>Name</th>
                    <th className={`${thCls} w-[95px]`}>Date of birth</th>
                    <th className={`${thCls} w-[100px]`}>Nationality</th>
                    <th className={`${thCls} w-[120px]`}>Passport / ID</th>
                    <th className={`${thCls} w-[90px]`}>Expiry</th>
                  </tr>
                </thead>
                <tbody>
                  {ppl.map((p, i) => (
                    <tr key={p.key} className="border-b border-[#E5E7EB]">
                      <td className={td}>{i + 1}</td>
                      <td className={td}>
                        {p.name}
                        {p.lead ? <span className="text-[#6B7280]"> · lead</span> : null}
                      </td>
                      <td className={td}>{p.dob || <span className="text-[#B45309]">missing</span>}</td>
                      <td className={td}>{p.nationality || <span className="text-[#B45309]">missing</span>}</td>
                      <td className={`${td} ${mono}`}>{p.passport || <span className="text-[#B45309] font-sans">missing</span>}</td>
                      <td className={td}>{p.expiry || <span className="text-[#B45309]">missing</span>}</td>
                    </tr>
                  ))}
                  {Array.from({ length: info.unnamed }).map((_, i) => (
                    <tr key={`empty-${i}`} className="border-b border-[#E5E7EB] text-[#B45309]">
                      <td className={td}>{ppl.length + i + 1}</td>
                      <td className={td} colSpan={5}>
                        Name to follow
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-2 text-[10.5px]">
                {pets ? (
                  <>
                    <b>Pet</b> {pets.details || `${Math.max(1, Number(pets.petCount) || 0)} · ${pets.petType || pets.species || "pet"}`}.{" "}
                  </>
                ) : null}
                {weapons ? (
                  <>
                    <b>Weapon</b> {String(weapons.details || weapons.type || weapons.description || "declared on board")}
                    {weapons.serialOrPermit ? ` · permit ${weapons.serialOrPermit}` : ""}.{" "}
                  </>
                ) : (
                  "No weapons. "
                )}
                Named {ppl.length} of {leg.pax} booked · {info.issues.length ? "incomplete" : "complete"}.
              </div>
              {info.issues.length > 0 && <div className="mt-1 text-[10.5px] text-[#B45309]">Not complete: {info.issues.join(" · ")}</div>}
            </div>
          );
        })}
        {view.legs.length === 0 && <p className="text-[#6B7280]">No legs on this trip.</p>}
        {services.length > 0 && (
          <>
            <Section>Services to coordinate</Section>
            <table className="w-full border-collapse text-[10.5px]">
              <tbody>
                {services.map((sv: any, i: number) => (
                  <tr key={sv.id || i}>
                    <td className={td}>{sv.legNumber ? `Leg ${sv.legNumber}` : "All legs"}</td>
                    <td className={td}>{sv.title || ({ limousine: "Ground transfer", helicopter: "Helicopter transfer", catering: "Catering" } as any)[sv.type] || "Service"}</td>
                    <td className={`${td} text-[#7a838d]`}>{[sv.vehicle, sv.passengers ? `${sv.passengers} pax` : "", sv.location, sv.instructions].filter(Boolean).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </DocPage>
    </div>
  );
}
