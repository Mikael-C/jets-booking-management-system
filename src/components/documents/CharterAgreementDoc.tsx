"use client";

import React from "react";
import { Booking, CancellationFeeStep } from "@/types/aviation";
import {
  agreementLinksFor,
  settingsFor,
  agreementNo,
  bankFor,
  clientParty,
  docMoney,
  docOptions,
  documentPricing,
  fmtDate,
  fmtDay,
  fmtDuration,
  legAircraft,
  legTiming,
  parseDocDate,
  placeOf,
  quoteNo,
  sameAircraftAllLegs,
  serviceRows,
  servicesSummary,
  tripWord,
  aircraftPhotos,
  isFloatingFleet,
  FLOATING_FLEET_TEXT,
  brandName
} from "@/lib/documentData";
import { AmountRow, DocPage, DocPhotos, Label, Ph, Section, Stamp, TitleBlock, mono, thCls, useDocSettings } from "./docKit";
import ServiceDetailsPage from "./ServiceDetailsPage";
import { FeeTable, ServiceTable } from "./docBlocks";
import TaxRows from "./TaxRows";

interface CharterAgreementDocProps {
  booking: Booking;
}

/** "More than 14 days", "7 to 14 days", "48 hours to 7 days", "Less than 48 hours, or no-show" */
function noticeText(s: CancellationFeeStep): string {
  const unit = (d: number) => (d > 0 && d <= 3 ? `${d * 24} hours` : `${d} days`);
  const min = Number(s.daysPriorMin) || 0;
  const max = s.daysPriorMax === null || s.daysPriorMax === undefined ? null : Number(s.daysPriorMax);
  if (max === null) return `More than ${unit(min)}`;
  if (min <= 0) return `Less than ${unit(max)}, or no-show`;
  return `${unit(min)} to ${unit(max)}`;
}

export default function CharterAgreementDoc({ booking }: CharterAgreementDocProps) {
  const settings = settingsFor(booking, useDocSettings());
  const company = settings.company;
  const cardFee = settings.pricing?.cardFeePercent ?? 3.5;
  const policy = (settings.cancellationPolicy || []).slice().sort((a, b) => (b.daysPriorMin || 0) - (a.daysPriorMin || 0));
  const terms = (settings.termsVersions || []).find((t) => t.isActive) || (settings.termsVersions || [])[0];
  const pricing = documentPricing(booking, cardFee);
  const cur = pricing.currency;
  const party = clientParty(booking);
  const number = agreementNo(booking);
  const clientSig: any = (booking as any).contractSignature || null;
  const wetSig: any = (booking as any).wetSignature || null;
  const signed = Boolean(booking.isContractSigned || clientSig?.signedAt || wetSig?.confirmedAt);
  const signedDate = fmtDate(booking.contractSignedDate || clientSig?.signedAt || wetSig?.confirmedAt || "");
  const issued = fmtDate((booking as any).quoteSentAt || booking.contractDate || booking.createdAt);
  const opts = docOptions(booking);
  const rows = serviceRows(booking);
  const servicesSum = pricing.services.reduce((s, l) => s + l.amount, 0);
  // Six pages (§20): terms · continued terms · signatures · price details · pets and weapons · e-signature certificate
  const pages = 6;
  const footer = `${number} · ${party.name}`;
  const docsHours = (settings as any).documents?.passengerDocsDeadlineHours;
  const paymentTerms = (settings as any).documents?.paymentTerms || booking.paymentDueDate || "";
  const same = sameAircraftAllLegs(booking);
  const bank = bankFor(settings, cur);
  const vatText = company.vatWording || company.vatExemptionClause;
  const dueRaw = parseDocDate(booking.paymentDueDate || "");
  const dueText = dueRaw ? fmtDate(dueRaw) : "";
  const deposit = Math.max(0, Number((booking as any).depositPaid || (booking as any).bookingDepositPaid || 0));

  // Legal documents the agreement incorporates, and the online signing link (R-093). Every link is clickable in the PDF.
  const links = agreementLinksFor(booking, settings);
  const checkInMinutes = (settings as any).documents?.checkInMinutes ?? 30;
  const eff = parseDocDate(terms?.effectiveDate);
  const formVersion = String((booking as any).documentSnapshot?.legalVersions?.C2 || terms?.version || "1.1").replace(/\s*\(?draft\)?\s*/gi, " ").trim();
  const formLine = `C2 · version ${String(formVersion).replace(/^v/i, "")}${eff ? ` · ${eff.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : ""}`;
  const versionOf = (code: string) => String((booking as any).documentSnapshot?.legalVersions?.[code] || "").replace(/\s*\(?draft\)?\s*/gi, " ").trim().replace(/^v/i, "");
  const A = ({ href, children }: { href: string; children: React.ReactNode }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-[#1D4ED8] underline decoration-[#93C5FD]">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    );
  const docs = [
    { code: "C1", name: "Brokerage Terms", link: links.terms },
    { code: "C3", name: "Cancellation Policy", link: links.cancellation },
    { code: "C5", name: "Privacy Notice", link: links.privacy }
  ];
  const DocLink = ({ code }: { code: string }) => {
    const d = docs.find((x) => x.code === code)!;
    const v = versionOf(code);
    return (
      <span>
        {code} {d.name}
        {v ? ` (version ${v})` : ""}: <A href={d.link.href}>{d.link.label}</A>
      </span>
    );
  };
  // Signed by hand (wet copy uploaded and confirmed by the desk): never recorded as an online signature (P1-8)
  const wetSigned = Boolean(clientSig?.method === "wet" || (wetSig?.confirmedAt && !clientSig?.signatureImage && clientSig?.method !== "online"));
  const stamp = signed ? (
    <div className="mt-1">
      <Stamp>{wetSigned ? "SIGNED BY HAND · copy confirmed by the desk" : clientSig || (booking as any).signedOnline ? "SIGNED ONLINE" : "SIGNED"}</Stamp>
    </div>
  ) : undefined;
  const counterSig: any = (booking as any).countersignature || null;

  // Who signs: the Authorised Owner, or the assistant when the assistant signs with authority
  const clientSigner =
    booking.signsAgreement === "assistant" && (booking.paName || booking.client?.paName)
      ? booking.paName || booking.client?.paName || ""
      : party.attn;
  const brand = brandName(settings);
  const photos = aircraftPhotos(booking);
  const floating = isFloatingFleet(booking);
  const legsLive = pricing.legs.map((x) => x.leg as any);
  const petsOf = (l: any) => (l?.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0);
  const tripPets: any[] = Array.isArray((booking as any).pets) ? (booking as any).pets : [];
  const weaponLegs = legsLive.map((l) => (l?.weapons && l.weapons.onBoard ? l.weapons : null));
  const hasAnnex = legsLive.some((l) => petsOf(l) > 0) || weaponLegs.some(Boolean) || tripPets.length > 0;
  const feeItems: any[] = ((booking as any).passengerFeeItems || []).filter((f: any) => f && Number(f.lineAtCost) > 0);
  const small = "text-[11px] leading-[1.45]";

  return (
    <div className="charter-agreement-document bg-transparent select-none print:max-w-none">
      {/* ───────── Page 1 · terms: flights, aircraft, price ───────── */}
      <DocPage footerLeft={footer} page={1} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={stamp} meta={[]} />
        <table className={`w-full border-collapse mb-2 ${small}`}>
          <tbody>
            <tr>
              <td className="px-[6px] py-[4px] border-b border-[#e3e6ea] text-[#7a838d] w-[20%]">Form</td>
              <td className="px-[6px] py-[4px] border-b border-[#e3e6ea]">
                {formLine} · <A href={links.form.href}>{links.form.label}</A>
              </td>
            </tr>
            <tr>
              <td className="px-[6px] py-[4px] border-b border-[#e3e6ea] text-[#7a838d]">Based on</td>
              <td className="px-[6px] py-[4px] border-b border-[#e3e6ea]">
                {quoteNo(booking)}
                {(booking as any).chosenOption ? ` · option ${(booking as any).chosenOption} chosen` : ""}
                {issued ? ` · issued ${issued}` : ""}
              </td>
            </tr>
            <tr>
              <td className="px-[6px] py-[4px] border-b border-[#e3e6ea] text-[#7a838d]">Incorporates</td>
              <td className="px-[6px] py-[4px] border-b border-[#e3e6ea]">
                {docs.map((d, i) => (
                  <React.Fragment key={d.code}>
                    {i ? " · " : ""}
                    <A href={d.link.href}>
                      {d.code} {d.name}
                      {versionOf(d.code) ? ` v${versionOf(d.code)}` : ""}
                    </A>
                  </React.Fragment>
                ))}
              </td>
            </tr>
          </tbody>
        </table>

        <div className={`border border-[#e3e6ea] rounded-[6px] px-3 py-[10px] my-2 ${small}`}>
          <div className="text-[10.5px] text-[#7a838d]">THE CLIENT</div>
          <span className="font-bold">{party.name || <Ph label="Client name" />}</span>
          {party.lines.length ? ` · ${party.lines.join(" · ")}` : ""}
          {party.account ? (
            <>
              {" "}
              · account <span className={mono}>{party.account}</span>
            </>
          ) : null}
          <div>Authorised signatory: {clientSigner || <Ph label="Name, Title" />}</div>
        </div>

        <Section className="mb-2">1 · Flights and aircraft</Section>
        <table className="w-full border-collapse mb-2">
          <thead>
            <tr className="border-b-2 border-[#111827]">
              <th className={`${thCls} w-[36px]`}>Leg</th>
              <th className={thCls}>Date</th>
              <th className={thCls}>Route</th>
              <th className={`${thCls} text-right`}>Departs</th>
              <th className={`${thCls} text-right`}>Arrives</th>
              <th className={thCls}>Aircraft</th>
              <th className={`${thCls} text-right`}>Passengers</th>
              <th className={`${thCls} text-right`}>Pets</th>
              {opts.showPricePerLeg && <th className={`${thCls} text-right`}>Charter price</th>}
            </tr>
          </thead>
          <tbody>
            {pricing.legs.map(({ leg, index, legNumber, price }) => {
              const ac = legAircraft(booking, leg, index);
              const t = legTiming(leg, ac as any);
              return (
                <tr key={`${legNumber}-${index}`} className="border-b border-[#E5E7EB] align-top">
                  <td className="py-[7px] px-[6px]">{legNumber}</td>
                  <td className="py-[7px] px-[6px] whitespace-nowrap">{fmtDay(leg.flightDate, true)}</td>
                  <td className="py-[7px] px-[6px]">
                    {placeOf(leg.origin)} → {placeOf(leg.destination)}
                    <div className="text-[11px] text-[#6B7280]">
                      {leg.origin?.icao} → {leg.destination?.icao}
                    </div>
                  </td>
                  <td className={`py-[7px] px-[6px] text-right ${mono}`}>{t.dep || "—"}</td>
                  <td className={`py-[7px] px-[6px] text-right ${mono}`}>
                    {t.arr || "—"}
                    {t.dayOffset > 0 ? <sup className="text-[9px] font-bold ml-0.5">+{t.dayOffset}</sup> : null}
                  </td>
                  <td className="py-[7px] px-[6px]">{ac.name || <Ph label="Aircraft" />}</td>
                  <td className="py-[7px] px-[6px] text-right">{leg.paxCount || leg.passengers?.length || ""}</td>
                  <td className="py-[7px] px-[6px] text-right">{petsOf(leg) || "—"}</td>
                  {opts.showPricePerLeg && <td className="py-[7px] px-[6px] text-right whitespace-nowrap">{docMoney(price, cur)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="mb-1">
          <DocPhotos photos={photos} height={96} />
        </div>
        {floating && <div className={`${small} text-[#6B7280] mt-1`}>{FLOATING_FLEET_TEXT}</div>}
        <div className={`${small} text-[#6B7280] mb-4 mt-1`}>Times are local. Arrival times are estimates from the flight time.</div>

        <Section className="mb-2">2 · Price and payment</Section>
        <div className="mb-2">
          {opts.showPricePerLeg ? (
            pricing.legs.map(({ leg, legNumber, price, index }) => (
              <AmountRow key={`p-${index}`} label={`Charter price · leg ${legNumber} · ${leg.origin?.icao || ""} → ${leg.destination?.icao || ""}`} amount={docMoney(price, cur)} />
            ))
          ) : (
            <AmountRow label={`Charter price · ${tripWord(booking)}`} amount={docMoney(pricing.charterTotal, cur)} />
          )}
          {pricing.passengerFees.length > 0 && (
            <AmountRow
              label={<>Passenger fees · at cost <span className="text-[#6B7280]">(per leg on page 4)</span></>}
              amount={docMoney(pricing.passengerFees.reduce((a, f) => a + f.amount, 0), cur)}
            />
          )}
          {rows.length > 0 && (
            <AmountRow
              label={<>Additional services · {servicesSummary(rows)} <span className="text-[#6B7280]">(details on page 4)</span></>}
              amount={servicesSum > 0 ? docMoney(servicesSum, cur) : "Included"}
            />
          )}
          <TaxRows booking={booking} vat={pricing.vat} currency={cur} fallbackWording={vatText} />
          <AmountRow label="Total" amount={<span className="text-[15px]">{docMoney(pricing.total, cur)}</span>} bold border="dark" />
          {deposit > 0 && (
            <>
              <AmountRow label="Less booking deposit already paid (direct requests)" amount={docMoney(-deposit, cur)} />
              <AmountRow label="Balance to pay" amount={docMoney(pricing.total - deposit, cur)} bold />
            </>
          )}
        </div>
      </DocPage>

      {/* ───────── Page 2 · terms continued ───────── */}
      <DocPage footerLeft={footer} page={2} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} meta={[]} />
        <Section className="mb-2">2 · Price and payment (continued)</Section>
        <div className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-1.5 text-[12.5px]">
          <Label className="pt-[2px]">Payment due</Label>
          <span>
            <Ph value={paymentTerms} label="e.g. within 14 days of signature, and in all cases before the first departure" />
            {dueText ? (
              <>
                . For this trip: <b>{dueText}</b>
              </>
            ) : null}
          </span>
          <Label className="pt-[2px]">Method</Label>
          <span>
            Bank transfer
            {bank ? (
              <>
                {" "}
                · {bank.bankName ? `${bank.bankName} · ` : ""}IBAN <span className={mono}>{bank.iban}</span>
                {bank.bic ? (
                  <>
                    {" "}
                    · BIC <span className={mono}>{bank.bic}</span>
                  </>
                ) : null}
              </>
            ) : (
              <>
                {" "}
                · <Ph label="bank account in Settings" />
              </>
            )}{" "}
            · reference <span className={mono}>{number}</span>; or card with {cardFee} % fee ({docMoney(pricing.card, cur)})
          </span>
          <Label className="pt-[2px]">Changes</Label>
          <span>A change in the number of passengers on a leg that changes the passenger fees is made by a revised agreement.</span>
        </div>

        <Section className="mt-6 mb-2">3 · Cancellation by the client</Section>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 border-[#111827]">
              <th className={thCls}>Notice before first departure</th>
              <th className={`${thCls} text-right`}>Fee (% of total)</th>
            </tr>
          </thead>
          <tbody>
            {policy.length > 0
              ? policy.map((s) => (
                  <tr key={s.id} className="border-b border-[#E5E7EB]">
                    <td className="py-[7px] px-[6px]">{noticeText(s)}</td>
                    <td className="py-[7px] px-[6px] text-right">{s.feePercentage} %</td>
                  </tr>
                ))
              : ["More than ... days", "... to ... days", "Less than ... hours, or no-show"].map((t, i) => (
                  <tr key={t} className="border-b border-[#E5E7EB]">
                    <td className="py-[7px] px-[6px]">
                      <Ph label={t} />
                    </td>
                    <td className="py-[7px] px-[6px] text-right">
                      <Ph label={i === 2 ? "100 %" : "... %"} />
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
        <p className="text-[11.5px] text-[#4B5563] mt-1.5 mb-0">
          Cancellation must be in writing. Full rules, including changes and refunds: <DocLink code="C3" />.
        </p>

        <Section className="mt-6 mb-2">4 · Passengers, pets and weapons</Section>
        <p className="m-0">
          The client provides the details of every passenger, pet and weapon no later than {docsHours || 48} hours before each leg (annex, page 5).
          Passengers are at the departure terminal at least {checkInMinutes} minutes before departure.
        </p>

        <Section className="mt-6 mb-2">5 · Terms</Section>
        <p className="m-0">
          This agreement incorporates <DocLink code="C1" />; <DocLink code="C3" />; and <DocLink code="C5" />, in the versions in force on the date
          of issue. If these documents and this agreement differ, this agreement applies.
        </p>

        <div className="border-2 border-[#111827] rounded-[10px] px-5 py-4 mt-6 text-[12.5px]">
          <div className="font-bold mb-2">By signing, the client confirms</div>
          <ul className="m-0 pl-0 list-none space-y-1">
            {[
              `the flights, aircraft, passengers per leg and the price: ${docMoney(pricing.total, cur)}, payable as in section 2;`,
              `having read and accepted C1 Brokerage Terms${versionOf("C1") ? ` ${versionOf("C1")}` : ""}, C3 Cancellation Policy${versionOf("C3") ? ` ${versionOf("C3")}` : ""} and C5 Privacy Notice${versionOf("C5") ? ` ${versionOf("C5")}` : ""};`,
              `that passenger, pet and weapon details will be provided ${docsHours || 48} hours before each leg;`,
              "that the person signing is authorised to sign for the client."
            ].map((t) => (
              <li key={t} className="flex gap-2">
                <span className="inline-block w-[12px] h-[12px] border border-[#111827] rounded-[2px] mt-[3px] shrink-0" />
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
      </DocPage>

      {/* ───────── Page 3 · signatures ───────── */}
      <DocPage footerLeft={footer} page={3} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} meta={[]} />
        <Section className="mb-2">6 · Signatures</Section>
        <div className="grid grid-cols-2 gap-12 mt-4">
          <div>
            <Label className={clientSig?.signatureImage ? "mb-1" : "mb-10"}>For the client</Label>
            {clientSig?.signatureImage && <img src={clientSig.signatureImage} alt="Client signature" className="h-[48px] object-contain" />}
            <div className="border-t border-[#111827] pt-2">
              <div className="font-bold">
                {clientSig?.name || clientSigner || <Ph label="Authorised person" />}
                {clientSig?.position ? `, ${clientSig.position}` : ""}
              </div>
              <div>{party.name}</div>
              <div>
                {signed && (clientSig?.signedAt || booking.contractSignedBy)
                  ? `Signed ${clientSig?.method === "wet" ? "by hand" : "online"} ${fmtDate(clientSig?.signedAt) || signedDate || ""} · certificate page 6`
                  : "Date ____________ Place ____________"}
              </div>
            </div>
          </div>
          <div>
            <Label className="mb-10">For {brand}</Label>
            <div className="border-t border-[#111827] pt-3 space-y-3 text-[12.5px]">
              <div>Name: ______________________________</div>
              <div>Title: ______________________________</div>
              <div>Date: ______________________________</div>
            </div>
          </div>
        </div>

        {!signed && (
          <div className="border border-[#C9A24A] bg-[#FBF6EA] rounded-[8px] px-4 py-3 mt-8 text-[12.5px]">
            <strong>Sign online:</strong>{" "}
            <span className={mono}>
              <A href={links.signHref}>{links.signLabel}</A>
            </span>
            <div className="text-[11.5px] text-[#4B5563]">
              Through the secure link sent by email. Signing confirms the booking: the trip is created, the invoice is issued with the payment date above,
              and the passenger details request is sent. A wet-signed copy has the same effect once {brand} confirms receipt.
            </div>
          </div>
        )}
      </DocPage>

      {/* ───────── Page 4 · price details (smaller type) ───────── */}
      <DocPage footerLeft={footer} page={4} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={<div className="text-[11px] text-[#7a838d]">Price details</div>} meta={[]} />
        <div className={small}>
          <Section className="mb-2">Price details · part of this agreement</Section>
          <AmountRow label={`Charter price · ${legAircraft(booking, (pricing.legs[0]?.leg || ({} as any)) as any, 0).name || "aircraft"} · ${tripWord(booking)}`} amount={docMoney(pricing.charterTotal, cur)} />

          {(feeItems.length > 0 || pricing.passengerFees.length > 0) && (
            <>
              <Section className="mt-4 mb-2">Passenger fees · at cost, per leg</Section>
              <FeeTable booking={booking} />
            </>
          )}

          {rows.length > 0 && (
            <>
              <Section className="mt-4 mb-2">Additional services</Section>
              <ServiceTable booking={booking} showPrices={opts.showServicePrices} />
            </>
          )}

          <Section className="mt-4 mb-2">Taxes</Section>
          <TaxRows booking={booking} vat={pricing.vat} currency={cur} fallbackWording={vatText} />
          <p className="text-[#6B7280] mt-2 mb-0">Totals on page 1 are binding.</p>
        </div>
      </DocPage>

      {/* ───────── Page 5 · annex: pets and weapons per leg ───────── */}
      <DocPage footerLeft={footer} page={5} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={<div className="text-[11px] text-[#7a838d]">Annex · pets and weapons</div>} meta={[]} />
        <Section className="mb-2">Annex · pets and weapons per leg</Section>
        {hasAnnex ? (
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b-2 border-[#111827]">
                <th className={thCls}>Item</th>
                <th className={thCls}>Details</th>
                <th className={thCls}>Travels with</th>
                {legsLive.map((_, i) => (
                  <th key={i} className={`${thCls} text-center`}>
                    Leg {i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(tripPets.length ? tripPets : legsLive.some((l) => petsOf(l)) ? [{ name: "Pet", species: "", breed: "", weightKg: 0, travels: "" }] : []).map((p: any, i: number) => (
                <tr key={`pet-${i}`} className="border-b border-[#E5E7EB]">
                  <td className="py-[6px] px-[6px]">Pet · {p.name || "—"}</td>
                  <td className="py-[6px] px-[6px]">{[p.species, p.breed, Number(p.weightKg) > 0 ? `${p.weightKg} kg` : "", p.travels].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="py-[6px] px-[6px]">{p.owner || p.with || "—"}</td>
                  {legsLive.map((l, li) => (
                    <td key={li} className="py-[6px] px-[6px] text-center">
                      {petsOf(l) ? "✓" : "—"}
                    </td>
                  ))}
                </tr>
              ))}
              {weaponLegs.some(Boolean) && (
                <tr className="border-b border-[#E5E7EB]">
                  <td className="py-[6px] px-[6px]">Weapon</td>
                  <td className="py-[6px] px-[6px]">
                    {(weaponLegs.find(Boolean) as any)?.type || "—"}
                    {(weaponLegs.find(Boolean) as any)?.serialOrPermit ? ` · ${(weaponLegs.find(Boolean) as any).serialOrPermit}` : ""}
                  </td>
                  <td className="py-[6px] px-[6px]">{(weaponLegs.find(Boolean) as any)?.carriedByName ? `${(weaponLegs.find(Boolean) as any).carriedByName} (carrier)` : "—"}</td>
                  {weaponLegs.map((w, li) => (
                    <td key={li} className="py-[6px] px-[6px] text-center">
                      {w ? "✓" : "—"}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <p className="m-0">No pets or weapons are booked on this trip.</p>
        )}
        <ul className={`${small} mt-3 pl-4`}>
          <li>Weapons travel only with the operating carrier’s written approval and valid permits for every country on the leg; permits are due 48 hours before the leg.</li>
          <li>Pets need their travel documents for each country; weight and cabin or hold are confirmed by the operating carrier.</li>
          <li>This annex is not shown on the client trip page. It goes to the operating carrier with the manifest.</li>
        </ul>
      </DocPage>

      {/* ───────── Page 6 · e-signature certificate ───────── */}
      <DocPage footerLeft={footer} page={6} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={<div className="text-[11px] text-[#7a838d]">{wetSigned ? "Signature record" : "E-signature certificate"}</div>} meta={[]} />
        <Section className="mb-2">{wetSigned ? "Signature record · signed by hand" : "E-signature certificate"}</Section>
        <table className="w-full border-collapse text-[12px]">
          <tbody>
            {(wetSigned
              ? [
                  ["Document", `${number} · 5 pages before this certificate`],
                  ["Signer", clientSig?.name || wetSig?.signerName ? `${clientSig?.name || wetSig?.signerName}${clientSig?.position || wetSig?.signerPosition ? `, ${clientSig?.position || wetSig?.signerPosition}` : ""} · for ${party.name}` : "—"],
                  ["Method", "Signed by hand · copy confirmed by the desk"],
                  ["Signed on", clientSig?.signedAt || wetSig?.signedAt ? fmtDate(clientSig?.signedAt || wetSig?.signedAt) : "—"],
                  ["Signed copy", `${wetSig?.fileName || "uploaded file"}${wetSig?.receivedVia ? ` · received via ${wetSig.receivedVia}` : ""}${wetSig?.uploadedBy ? ` · uploaded by ${wetSig.uploadedBy}` : ""}${wetSig?.uploadedAt ? ` on ${fmtDate(wetSig.uploadedAt)}` : ""}`],
                  ["Confirmed by", `${wetSig?.confirmedBy || clientSig?.confirmedBy || "—"}${wetSig?.confirmedAt ? ` · ${fmtDate(wetSig.confirmedAt)} ${new Date(wetSig.confirmedAt).toISOString().slice(11, 16)} UTC` : ""}`],
                  ["Terms", ["C1", "C3", "C5"].map((c) => `${c}${versionOf(c) ? ` v${versionOf(c)}` : ""}`).join(" · ")],
                  ["Countersigned", counterSig ? `${[counterSig.name, counterSig.title && counterSig.title !== counterSig.name ? counterSig.title : ""].filter(Boolean).join(", ")} · ${fmtDate(counterSig.at)}` : "—"],
                  ["Resulting records", signed ? `${String((booking as any).tripId || "")} · invoice issued on signature` : "—"]
                ]
              : [
                  ["Document", `${number} · 5 pages before this certificate`],
                  ["Signer", clientSig?.name ? `${clientSig.name}${clientSig.position ? `, ${clientSig.position}` : ""} · for ${party.name}` : "After signature"],
                  ["Email", clientSig?.email ? `${clientSig.email} · one-time code verified` : "—"],
                  ["Signed", clientSig?.signedAt ? `${fmtDate(clientSig.signedAt)} · ${new Date(clientSig.signedAt).toISOString().slice(11, 19)} UTC` : "—"],
                  ["Method", clientSig ? "Online with a one-time code" : "—"],
                  ["IP address", clientSig?.ip || "—"],
                  ["Confirmations ticked", clientSig ? "4 of 4" : "—"],
                  ["Terms accepted", ["C1", "C3", "C5"].map((c) => `${c}${versionOf(c) ? ` v${versionOf(c)}` : ""}`).join(" · ")],
                  ["Countersigned", counterSig ? `${[counterSig.name, counterSig.title && counterSig.title !== counterSig.name ? counterSig.title : ""].filter(Boolean).join(", ")} · ${fmtDate(counterSig.at)}` : "[name, title] · [date and time]"],
                  ["Resulting records", signed ? `${String((booking as any).tripId || "")} · invoice issued on signature` : "—"]
                ]
            ).map(([k, v]) => (
              <tr key={k} className="border-b border-[#E5E7EB]">
                <td className="py-[6px] px-[6px] text-[#6B7280] w-[30%]">{k}</td>
                <td className="py-[6px] px-[6px]">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocPage>
    </div>
  );
}

/** Services table for the price-details page (prices shown or hidden by the desk setting). */
function ServiceDetailsInline({ booking, showPrices, currency }: { booking: Booking; showPrices: boolean; currency: string }) {
  const rows = serviceRows(booking);
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b-2 border-[#111827]">
          <th className={thCls}>Service</th>
          <th className={thCls}>Details</th>
          <th className={`${thCls} text-right`}>Price</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r: any, i: number) => (
          <tr key={i} className="border-b border-[#E5E7EB]">
            <td className="py-[5px] px-[6px]">{r.title || r.label || r.name}</td>
            <td className="py-[5px] px-[6px] text-[#6B7280]">{r.details || r.detail || ""}</td>
            <td className="py-[5px] px-[6px] text-right">{showPrices ? (Number(r.amount ?? r.price) ? docMoney(Number(r.amount ?? r.price), currency) : "Included") : "included"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
