"use client";

/**
 * Money tab · price build of the current version, from the figures saved with it (no sample data).
 * Super admin, admin and finance see buying price and margins; operations sees the client lines only (D11).
 */
import React from "react";
import Link from "next/link";
import type { Booking } from "@/types/aviation";
import { docMoney, documentPricing, legAircraft, round2, serviceRows, versionOf, tripToken } from "@/lib/documentData";

const MARGIN_ROLES = ["super_admin", "admin", "finance"];

export default function TripPriceBuild({ trip, role, settings, operatorName }: { trip: Booking; role?: string; settings: any; operatorName?: string }) {
  const b: any = trip;
  const p: any = trip.pricing || {};
  const cardFee = Number(settings?.pricing?.cardFeePercent ?? 3.5);
  const pr = documentPricing(trip, cardFee, Boolean(settings?.pricing?.cardSurchargeMode));
  const cur = pr.currency;
  const m = (n: number) => docMoney(round2(Number(n) || 0), cur);
  const canSeeMargins = MARGIN_ROLES.includes(String(role || ""));
  const ver = versionOf(trip);

  const buying = Number(p.operatorCost ?? p.flightPrice) || 0;
  const feeCost = round2(pr.passengerFees.reduce((a, f) => a + f.amount, 0));
  const svcRows = serviceRows(trip);
  const svcClient = round2(pr.services.reduce((a, s) => a + s.amount, 0));
  const svcBuying = Number(p.servicesBuying) || 0;
  const companyCharter = Number(p.companyMargin) || 0;
  const curatorCharter = Number(p.agentCommission) || 0;
  const companyTotal = p.companyTotal !== undefined ? Number(p.companyTotal) || 0 : companyCharter;
  const curatorTotal = p.curatorTotal !== undefined ? Number(p.curatorTotal) || 0 : curatorCharter;
  const tierPct = buying > 0 && companyCharter > 0 ? Math.round((companyCharter / buying) * 1000) / 10 : 0;
  const curPct = buying + companyCharter > 0 && curatorCharter > 0 ? Math.round((curatorCharter / (buying + companyCharter)) * 1000) / 10 : 0;
  // The Curator on the trip: name, else the email the trip is linked to
  const curator = String(b.agentName || b.agentEmail || "").trim();
  const taxes = Number(p.vatAmount) || 0;
  const tiers: any[] = Array.isArray(settings?.pricing?.marginTiers) ? settings.pricing.marginTiers : [];
  const legs = (trip.legs || []).filter((l: any) => l && !l.isCancelled);
  const acName = legs[0] ? legAircraft(trip, legs[0] as any, 0).name : "";
  const deskPrice = round2(pr.total - taxes - curatorTotal);
  const overrides = Object.keys((b.builderState && b.builderState.lineOverrides) || {}).length + (b.builderState?.charterOverrides ? Object.keys(b.builderState.charterOverrides).length : 0);
  const method = String(b.paymentMethod || b.preferredPaymentMethod || "Bank transfer");
  const row = (label: React.ReactNode, sub: React.ReactNode, value: React.ReactNode, strong = false) => (
    <div className={`flex items-start justify-between gap-3 ${strong ? "font-bold text-slate-900" : "text-slate-700"}`}>
      <div className="min-w-0">
        <span className={strong ? "" : "font-medium text-slate-800"}>{label}</span>
        {sub ? <span className="text-slate-400 ml-1.5 text-[12px]">{sub}</span> : null}
      </div>
      <span className="font-mono whitespace-nowrap">{value}</span>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 m-0">Price build · version -{ver}</h3>
          <div className="space-y-3 text-xs">
            {canSeeMargins && (
              <>
                {row("Operator cost", [operatorName, acName].filter(Boolean).join(" · "), m(buying))}
                {row("Company margin", tierPct ? `${tierPct} % of buying · admin only` : "admin only", m(companyCharter))}
                {row("Curator mark-up", curator ? `${curator}${curPct ? ` · ${curPct} %` : ""}` : "no Curator", m(curatorCharter))}
                {!curator && curatorCharter > 0.005 && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[12px] text-red-800">
                    A Curator mark-up of {m(curatorCharter)} is in the client price, but no Curator is linked to this trip. Revise the booking to link the
                    Curator or remove the mark-up.
                  </div>
                )}
                {b.curatorRateOverride && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">
                    Curator mark-up {b.curatorRateOverride.pct} % is above the {b.curatorRateOverride.cap || 12} % cap · override by {b.curatorRateOverride.by}
                    {b.curatorRateOverride.at ? ` on ${new Date(b.curatorRateOverride.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}
                    {b.curatorRateOverride.reason ? ` · “${b.curatorRateOverride.reason}”` : ""}
                  </div>
                )}
                {!b.curatorRateOverride && curator && curPct > 12 && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[12px] text-red-800">
                    Curator mark-up {curPct} % is above the 12 % cap with no recorded override. Revise the booking to correct it.
                  </div>
                )}
                {(Number(p.feeCompanyMargin) || Number(p.feeCuratorMarkup)) > 0 &&
                  row("Fee margins", "company and Curator, folded into the charter", m((Number(p.feeCompanyMargin) || 0) + (Number(p.feeCuratorMarkup) || 0)))}
              </>
            )}
            {canSeeMargins &&
              buying > 0 &&
              (() => {
                // Operator cost + both margins + fee margins = the charter price printed on documents
                const built = round2(buying + companyCharter + curatorCharter + (Number(p.feeCompanyMargin) || 0) + (Number(p.feeCuratorMarkup) || 0));
                if (Math.abs(built - pr.charterTotal) <= 0.01) return null;
                return (
                  <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">
                    Operator cost and margins add up to {m(built)}, the charter price below is {m(pr.charterTotal)} (difference {m(round2(pr.charterTotal - built))}).
                    Revise the booking to save the price again.
                  </div>
                );
              })()}
            <div className="pt-2 border-t border-slate-100">{row("Charter price", canSeeMargins ? "as printed on documents" : "", m(pr.charterTotal), true)}</div>
            {pr.passengerFees.map((f, i) => (
              <React.Fragment key={`f${i}`}>{row(f.label, "at cost", m(f.amount))}</React.Fragment>
            ))}
            {svcRows.map((s, i) => (
              <React.Fragment key={`s${i}`}>{row(s.title, `leg ${s.leg}${s.detail ? ` · ${s.detail}` : ""}`, s.included ? "included" : m(s.amount))}</React.Fragment>
            ))}
            {svcRows.length === 0 && pr.services.length > 0 && row("Additional services", "", m(svcClient))}
            {row(p.taxExempt ? "Taxes · exempt" : "Taxes", p.taxExempt ? p.taxExemptWording || "" : "per leg, from the tax table", m(taxes))}
            <div className="pt-3 border-t border-slate-200">
              {!pr.cardSurchargeMode ? (
                <>
                  <div className="flex items-center justify-between text-sm font-bold text-slate-900">
                    <span>Charter price (documents / card / late transfer)</span>
                    <span className="font-mono text-base">{m(pr.docTotal)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-slate-600 mt-1">
                    <span>Bank transfer price (within 48 h of signature)</span>
                    <span className="font-mono">{m(pr.bankTransferTotal)}</span>
                  </div>
                  {pr.transferDiff > 0.005 && (
                    <div className="flex items-center justify-between text-[12px] text-slate-500 mt-1">
                      <span>48 h transfer vs Charter difference (company only)</span>
                      <span className="font-mono">+{m(pr.transferDiff)}</span>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between text-sm font-bold text-slate-900">
                    <span>Client total</span>
                    <span className="font-mono text-base">{m(pr.total)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-slate-500 mt-1">
                    <span>Card payment (+{cardFee} %)</span>
                    <span className="font-mono">{m(pr.card)} if paid by card</span>
                  </div>
                </>
              )}
              {canSeeMargins && (
                <div className="flex items-center justify-between text-[12px] text-slate-500 mt-1">
                  <span>Company total · Curator total</span>
                  <span className="font-mono">
                    {m(companyTotal)} · {m(curatorTotal)}
                  </span>
                </div>
              )}
              {canSeeMargins && svcRows.length > 0 && svcBuying > 0 && (
                <div className="flex items-center justify-between text-[12px] text-slate-500 mt-1">
                  <span>
                    Services buying cost (internal, not added to the client total)
                    {Number(p.servicesExtra) > 0 ? ` · company extra ${m(Number(p.servicesExtra) || 0)}` : ""}
                  </span>
                  <span className="font-mono">{m(svcBuying)}</span>
                </div>
              )}
              {(() => {
                // The client lines above add up to the client total; say so when they do not (older saved figures)
                const lines = round2(
                  pr.charterTotal +
                    pr.passengerFees.reduce((a, f) => a + f.amount, 0) +
                    (svcRows.length ? svcRows.reduce((a, r) => a + (r.included ? 0 : Number(r.amount) || 0), 0) : svcClient) +
                    taxes
                );
                const target = pr.total;
                if (!(target > 0) || Math.abs(lines - target) <= 0.01) return null;
                return (
                  <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">
                    The lines above add up to {m(lines)}, not {m(target)}. Revise the booking to save the price again.
                  </div>
                );
              })()}
            </div>
            {feeCost === 0 && svcRows.length === 0 && buying === 0 && <div className="text-slate-400">This version has no saved price yet.</div>}
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 m-0">Settings for this trip</h3>
          <div className="grid grid-cols-2 gap-4 text-xs">
            {[
              ["Currency", cur],
              ["Payment", method],
              ["Margin tier", tierPct ? `${tierPct} %` : "—"],
              ["Overrides", overrides ? `${overrides} line(s) overridden · logged in History` : "None · tier and Curator rate"],
              ["Taxes", p.taxExempt ? "Exempt · logged" : "From the tax table"],
              ["Services", p.servicesApplyMargins ? "Trip margins on" : "At the selling price"]
            ]
              .filter(([k]) => canSeeMargins || !["Margin tier", "Overrides"].includes(k))
              .map(([k, v]) => (
                <div key={k}>
                  <div className="text-[12px] font-bold uppercase text-slate-400 tracking-wider mb-1">{k}</div>
                  <div className="text-slate-800">{v}</div>
                </div>
              ))}
          </div>
          {canSeeMargins && tiers.length > 0 && (
            <p className="text-xs text-slate-400 leading-relaxed m-0">
              Margin tiers (from Settings):{" "}
              {tiers
                .map((t: any) => `${t.marginPercent ?? t.percent} % ${t.label || (t.maxCost ? `up to ${docMoney(t.maxCost, cur)}` : "")}`.trim())
                .join(" · ")}
              .
            </p>
          )}
          <p className="text-xs text-slate-500 m-0">
            Prices change through a revision, so every change is versioned and logged.{" "}
            <Link href={`/bookings/${trip.id}/revise`} className="text-[#1f4f80] underline">
              Revise booking
            </Link>
          </p>
        </div>
      </div>

      {canSeeMargins && (
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-slate-900 m-0">Who sees what</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-bold uppercase text-[12px] tracking-wider">
                  <th className="py-2.5 pr-4">Line</th>
                  <th className="py-2.5 px-4">Admin</th>
                  <th className="py-2.5 px-4">Curator portal</th>
                  <th className="py-2.5 pl-4">Client documents</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {[
                  [`Operator name and cost (${m(buying)})`, "✓", "—", "—"],
                  [`Company total · charter, fee and service margins (${m(companyTotal)})`, "✓", "—", "—"],
                  [curator ? `Curator total · charter and fee mark-ups (${m(curatorTotal)})` : `Curator mark-up (no Curator${curatorTotal > 0.005 ? ` · ${m(curatorTotal)} in the price` : ""})`, "✓", curator ? "✓ own only" : "—", "—"],
                  [`Desk price to the Curator (${m(deskPrice)})`, "✓", curator ? "✓" : "—", "—"],
                  [`Client total and services (${m(pr.total)})`, "✓", curator ? "✓" : "—", "✓"]
                ].map((r) => (
                  <tr key={r[0]}>
                    <td className="py-2.5 pr-4 font-medium text-slate-800">{r[0]}</td>
                    {r.slice(1).map((c, i) => (
                      <td key={i} className={`py-2.5 ${i === 2 ? "pl-4" : "px-4"} ${c.startsWith("✓") ? "text-emerald-600 font-bold" : "text-slate-400"}`}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[11px] text-slate-400">Trip TRI-{tripToken(trip)} · figures from version -{ver}</div>
        </div>
      )}
    </div>
  );
}
