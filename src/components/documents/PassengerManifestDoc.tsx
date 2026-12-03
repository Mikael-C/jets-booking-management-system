"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import { legPassengerView, legInfo } from "@/lib/legPassengers";
import { fmtDate, tripNo, tripToken, versionOf, pad3 } from "@/lib/documentData";
import { DocPage, Letterhead, Section, TitleBlock, mono, thCls } from "./docKit";

/**
 * Passenger manifest MF-{trip}-{nnn} (client change 12): for the operator only. One table per leg with every
 * passenger's full details, then the pets and weapons on that leg. Unnamed seats print as empty rows.
 * Sent by a desk user from the trip's Documents tab once every leg is complete.
 */
export default function PassengerManifestDoc({ booking }: { booking: Booking }) {
  const { contacts } = useAviation() as any;
  const view = legPassengerView(booking.legs || [], contacts || []);
  const sends: any[] = Array.isArray((booking as any).manifestSends) ? (booking as any).manifestSends : [];
  const number = `MF-${tripToken(booking)}-${pad3(Math.max(1, sends.length))}`;
  const live = (booking.legs || []).filter((l) => l && !l.isCancelled);
  const td = "py-[6px] px-[6px] align-top";

  return (
    <div className="passenger-manifest-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · operator only · confidential`} page={1} pages={1}>
        <Letterhead />
        <TitleBlock
          title="Passenger manifest"
          meta={[
            { label: "Manifest", value: number, mono: true },
            { label: "Trip", value: tripNo(booking), mono: true },
            { label: "Version", value: `-${versionOf(booking)}` },
            { label: "Issued", value: fmtDate(new Date()) }
          ]}
        />
        <p className="text-[12px] text-[#4B5563] mb-4">For the operator only. Personal data for crew, handling and border formalities; not for onward distribution.</p>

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
                {leg.departs ? ` · ${leg.departs.slice(0, 5)}` : ""} · {leg.pax} booked
              </Section>
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="border-b-2 border-[#111827]">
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
              <div className="grid grid-cols-2 gap-6 mt-2 text-[12.5px]">
                <div>
                  <span className="font-semibold">Pets · </span>
                  {pets ? `${Math.max(1, Number(pets.petCount) || 0)}${pets.details || pets.species ? ` · ${pets.details || pets.species}` : ""}` : "none"}
                </div>
                <div>
                  <span className="font-semibold">Weapons · </span>
                  {weapons ? String(weapons.details || weapons.description || "declared on board") : "none"}
                </div>
              </div>
              {info.issues.length > 0 && <div className="mt-1 text-[12px] text-[#B45309]">Not complete: {info.issues.join(" · ")}</div>}
            </div>
          );
        })}
        {view.legs.length === 0 && <p className="text-[#6B7280]">No legs on this trip.</p>}
      </DocPage>
    </div>
  );
}
