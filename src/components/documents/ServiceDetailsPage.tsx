"use client";

import React from "react";
import type { Booking } from "@/types/aviation";
import { docMoney, serviceRows } from "@/lib/documentData";
import { DocPage, TitleBlock, Section } from "./docKit";

/** "Service details" page shared by legacy quotation/agreement paths (FE5556 styling). */
export function hasServiceDetails(booking: Booking): boolean {
  return serviceRows(booking).length > 0;
}

export default function ServiceDetailsPage({
  booking,
  footerLeft,
  page,
  pages,
  showPrices,
  currency
}: {
  booking: Booking;
  footerLeft: string;
  page: number;
  pages: number;
  showPrices: boolean;
  currency: string;
}) {
  const rows = serviceRows(booking);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const hasChauffeur = rows.some((r) => r.kind === "limousine");

  return (
    <DocPage footerLeft={footerLeft} page={page} pages={pages}>
      <TitleBlock title="Service details" id={String(footerLeft || "").split(" · ")[0]} meta={[]} />

      {rows.length > 0 && (
        <div className="doc-small">
          <Section className="mt-0">Additional services</Section>
          <table className="doc-d">
            <thead>
              <tr>
                <th className="w-[48px]">Leg</th>
                <th>Service</th>
                {showPrices && <th className="n w-[120px]">Price</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.title}-${i}`}>
                  <td>{r.leg}</td>
                  <td>
                    <div className="font-bold">{r.title}</div>
                    {r.detail && <div className="text-[#4A5566]">{r.detail}</div>}
                  </td>
                  {showPrices && <td className="n">{r.included ? "Included" : docMoney(r.amount, currency)}</td>}
                </tr>
              ))}
              {showPrices && (
                <tr className="tot">
                  <td />
                  <td>Additional services total</td>
                  <td className="n">{docMoney(total, currency)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {hasChauffeur && (
        <p className="text-[11.5px] text-[#4A5566] mt-6 mb-0">
          Chauffeurs wait at the aircraft or the terminal exit with a name board. Pick-up times follow the actual landing time; waiting time on the day is
          included.
        </p>
      )}
    </DocPage>
  );
}
