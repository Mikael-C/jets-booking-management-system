"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import Oid from "@/components/ui/Oid";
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
  legAircraft,
  legTiming,
  parseDocDate,
  placeOf,
  quoteNo,
  sameAircraftAllLegs,
  serviceRows,
  tripWord,
  aircraftPhotos,
  isFloatingFleet,
  FLOATING_FLEET_TEXT,
  brandName,
  round2
} from "@/lib/documentData";
import { Box, ConfirmBox, DocPage, DocPhotos, GoldBox, Label, Ph, Section, Stamp, TitleBlock, useDocSettings } from "./docKit";
import { PriceBlock, ServiceTable, noticeText } from "./docBlocks";
import TaxRows from "./TaxRows";

interface CharterAgreementDocProps {
  booking: Booking;
}

export default function CharterAgreementDoc({ booking }: CharterAgreementDocProps) {
  const settings = settingsFor(booking, useDocSettings());
  const company = settings.company;
  const cardFee = settings.pricing?.cardFeePercent ?? 3.5;
  const policy = (settings.cancellationPolicy || []).slice().sort((a, b) => (b.daysPriorMin || 0) - (a.daysPriorMin || 0));
  const terms = (settings.termsVersions || []).find((t) => t.isActive) || (settings.termsVersions || [])[0];
  const pricing = documentPricing(booking, cardFee, settings.pricing?.cardSurchargeMode);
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

  const links = agreementLinksFor(booking, settings);
  const checkInMinutes = (settings as any).documents?.checkInMinutes ?? 30;
  const eff = parseDocDate(terms?.effectiveDate);
  const formVersion = String((booking as any).documentSnapshot?.legalVersions?.C2 || terms?.version || "1.1")
    .replace(/\s*\(?draft\)?\s*/gi, " ")
    .trim();
  const formLine = `C2 · version ${String(formVersion).replace(/^v/i, "")}${eff ? ` · ${eff.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : ""}`;
  const versionOf = (code: string) =>
    String((booking as any).documentSnapshot?.legalVersions?.[code] || "")
      .replace(/\s*\(?draft\)?\s*/gi, " ")
      .trim()
      .replace(/^v/i, "");

  const A = ({ href, children }: { href: string; children: React.ReactNode }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-[#1E2D44] underline decoration-[#B6924F] font-medium">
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

  const wetSigned = Boolean(clientSig?.method === "wet" || (wetSig?.confirmedAt && !clientSig?.signatureImage && clientSig?.method !== "online"));
  const stamp = signed ? (
    <Stamp>{wetSigned ? "SIGNED BY HAND · copy confirmed by desk" : clientSig || (booking as any).signedOnline ? "SIGNED ONLINE" : "SIGNED"}</Stamp>
  ) : undefined;
  const counterSig: any = (booking as any).countersignature || null;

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
  const firstAircraft = pricing.legs[0] ? legAircraft(booking, pricing.legs[0].leg as any, 0) : null;
  const qNo = quoteNo(booking);
  const servicesSum = round2(pricing.services.reduce((s, l) => s + l.amount, 0));

  return (
    <div className="charter-agreement-document bg-transparent select-none print:max-w-none">
      {/* ───────── Page 1 · parties, flights & aircraft, price ───────── */}
      <DocPage footerLeft={footer} page={1} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={stamp} meta={[]} />

        <table className="doc-d doc-small mb-2">
          <tbody>
            <tr>
              <td className="doc-lbl w-[20%]">Form</td>
              <td>
                {formLine} · <A href={links.form.href}>{links.form.label}</A>
              </td>
            </tr>
            <tr>
              <td className="doc-lbl">Based on</td>
              <td>
                <Oid id={qNo} className="oid-print" />
                {(booking as any).chosenOption ? ` · option ${(booking as any).chosenOption} chosen` : ""}
                {issued ? ` · issued ${issued}` : ""}
              </td>
            </tr>
            <tr>
              <td className="doc-lbl">Incorporates</td>
              <td>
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

        <div className="grid grid-cols-2 gap-4 my-[10px]">
          <Box className="doc-small my-0">
            <Label className="mb-1">The client</Label>
            <div className="font-bold text-[#1E2D44]">{party.name || <Ph label="Client name" />}</div>
            {party.lines.length > 0 && <div>{party.lines.join(" · ")}</div>}
            {party.account && (
              <div>
                Account <Oid id={party.account} className="oid-print" />
              </div>
            )}
            <div className="mt-1 text-[#4A5566]">Signatory: {clientSigner || <Ph label="Name, Title" />}</div>
          </Box>
          <Box className="doc-small my-0">
            <Label className="mb-1">The company</Label>
            <div className="font-bold text-[#1E2D44]">{(company as any).legalEntity || company.name || <Ph label="Company name" />}</div>
            {company.address && <div>{company.address}</div>}
            <div>
              {[(company as any).registrationNumber ? `FN ${(company as any).registrationNumber}` : (company as any).commercialRegistry, (company as any).vatNumber ? `VAT ${(company as any).vatNumber}` : ""]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {(company as any).email && <div className="mt-1 text-[#4A5566]">{(company as any).email}</div>}
          </Box>
        </div>

        <Section>1 · Flights and aircraft</Section>
        <table className="doc-d">
          <thead>
            <tr>
              <th className="w-[36px]">Leg</th>
              <th>Date</th>
              <th>Route</th>
              <th>Departs</th>
              <th>Arrives</th>
              {!same && <th>Aircraft</th>}
              <th className="c">Passengers</th>
              <th className="c">Pets</th>
              {opts.showPricePerLeg && <th className="n">Charter</th>}
            </tr>
          </thead>
          <tbody>
            {pricing.docLegs.map(({ leg, index, legNumber, price }) => {
              const ac = legAircraft(booking, leg, index);
              const t = legTiming(leg, ac as any);
              return (
                <tr key={`${legNumber}-${index}`}>
                  <td>{legNumber}</td>
                  <td className="whitespace-nowrap">{fmtDay(leg.flightDate, true)}</td>
                  <td>
                    {placeOf(leg.origin)} → {placeOf(leg.destination)}
                    <div className="text-[11px] text-[#4A5566]">
                      {leg.origin?.icao} → {leg.destination?.icao}
                    </div>
                  </td>
                  <td>{t.dep || "—"}</td>
                  <td>
                    {t.arr || "—"}
                    {t.dayOffset > 0 ? <sup className="text-[9px] font-bold ml-0.5">+{t.dayOffset}</sup> : null}
                  </td>
                  {!same && <td>{ac.name || <Ph label="Aircraft" />}</td>}
                  <td className="c">{leg.paxCount || leg.passengers?.length || "—"}</td>
                  <td className="c">{petsOf(leg) || "—"}</td>
                  {opts.showPricePerLeg && <td className="n">{docMoney(price, cur)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>

        {same && firstAircraft?.name && (
          <div className="text-[12.5px] my-[6px]">
            <b>Aircraft:</b> {firstAircraft.name}
            {[firstAircraft.category, firstAircraft.seats ? `${firstAircraft.seats} seats` : ""].filter(Boolean).length
              ? ` (${[firstAircraft.category, firstAircraft.seats ? `${firstAircraft.seats} seats` : ""].filter(Boolean).join(" · ")})`
              : ""}
          </div>
        )}

        <div className="my-2">
          <DocPhotos photos={photos} height={64} />
        </div>
        {floating && <div className="text-[11.5px] text-[#4A5566] mt-1">{FLOATING_FLEET_TEXT}</div>}
        <div className="text-[11.5px] text-[#4A5566] mt-1 mb-2">Times are local. Arrival times are estimates from the flight time.</div>

        <Section>2 · Price</Section>
        {!opts.showPricePerLeg && deposit <= 0 ? (
          <PriceBlock booking={booking} detailsRef="page 4" fallbackWording={vatText} transferDeadline="by the deadline in section 3" />
        ) : (
          <>
            <table className="doc-d">
              <tbody>
                {opts.showPricePerLeg ? (
                  pricing.docLegs.map(({ leg, legNumber, price, index }) => (
                    <tr key={`p-${index}`}>
                      <td>
                        Charter price · leg {legNumber} · {leg.origin?.icao || ""} → {leg.destination?.icao || ""}
                      </td>
                      <td className="n font-semibold">{docMoney(price, cur)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td style={{ padding: "13px 6px" }}>
                      <div className="font-bold text-[14px]">Charter price · {tripWord(booking)}</div>
                      <div className="text-[11.5px] text-[#4A5566] mt-[1px]">
                        Includes passenger fees{opts.servicesOneLine && rows.length > 0 ? " and the additional services listed on page 4" : ""}
                      </div>
                    </td>
                    <td className="n font-bold text-[14px]" style={{ padding: "13px 6px" }}>
                      {docMoney(pricing.docCharterTotal, cur)}
                    </td>
                  </tr>
                )}
                {rows.length > 0 && !opts.servicesOneLine && (
                  <tr>
                    <td>
                      Additional services <span className="text-[#4A5566]">(details on page 4)</span>
                    </td>
                    <td className="n">{servicesSum > 0 ? docMoney(servicesSum, cur) : "Included"}</td>
                  </tr>
                )}
                <TaxRows asRows booking={booking} vat={pricing.vat} currency={cur} fallbackWording={vatText} />
                <tr className="tot">
                  <td>Total</td>
                  <td className="n">{docMoney(pricing.docTotal, cur)}</td>
                </tr>
                {deposit > 0 && (
                  <>
                    <tr className="sub">
                      <td>Less booking deposit already paid</td>
                      <td className="n">{docMoney(-deposit, cur)}</td>
                    </tr>
                    <tr className="tot">
                      <td>Balance to pay</td>
                      <td className="n">{docMoney(round2(pricing.docTotal - deposit), cur)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
            {!pricing.cardSurchargeMode && pricing.transferDiff > 0.005 && (
              <div className="flex items-baseline justify-between gap-4 px-[6px] py-[13px] border-b border-[#D6CCBA]">
                <div>
                  <div className="font-bold text-[14px]">Bank transfer price</div>
                  <div className="text-[11.5px] text-[#4A5566] mt-[1px]">
                    Save {docMoney(pricing.transferDiff, cur)} when full funds are received by bank transfer by the deadline in section 3
                  </div>
                </div>
                <div className="font-bold text-[19px] whitespace-nowrap">{docMoney(pricing.bankTransferTotal, cur)}</div>
              </div>
            )}
            <div className="text-[11.5px] text-[#4A5566] mt-[8px]">No other fee applies for any payment method.</div>
          </>
        )}
      </DocPage>

      {/* ───────── Page 2 · payment, cancellation, passengers, terms ───────── */}
      <DocPage footerLeft={footer} page={2} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} meta={[]} />
        <Section className="mt-0">3 · Payment</Section>
        <table className="doc-d">
          <tbody>
            <tr>
              <td className="doc-lbl w-[26%]">Payment due</td>
              <td>
                <Ph value={paymentTerms} label="e.g. 100 % on signature, and in all cases before the first departure" />
                {dueText ? (
                  <>
                    . For this trip: <b>{dueText}</b>
                  </>
                ) : null}
              </td>
            </tr>
            <tr>
              <td className="doc-lbl">Bank transfer</td>
              <td>
                {bank ? (
                  <>
                    {bank.bankName ? `${bank.bankName} · ` : ""}IBAN <span className="font-mono">{bank.iban}</span>
                    {bank.bic ? (
                      <>
                        {" "}
                        · BIC <span className="font-mono">{bank.bic}</span>
                      </>
                    ) : null}
                  </>
                ) : (
                  <Ph label="bank account in Settings" />
                )}{" "}
                · reference <Oid id={number} className="oid-print" />
                {!pricing.cardSurchargeMode && pricing.transferDiff > 0.005
                  ? `. The lower bank transfer price (${docMoney(pricing.bankTransferTotal, cur)}) applies only if full cleared funds arrive within 48 hours of signature; otherwise the difference (${docMoney(pricing.transferDiff, cur)}) is invoiced.`
                  : "."}
              </td>
            </tr>
            <tr>
              <td className="doc-lbl">Card</td>
              <td>
                {pricing.cardSurchargeMode
                  ? `Accepted with a ${cardFee} % processing fee (${docMoney(pricing.card, cur)}).`
                  : `Accepted at the Total price (${docMoney(pricing.docTotal, cur)}) with no card surcharge.`}
              </td>
            </tr>
            <tr>
              <td className="doc-lbl">Payer</td>
              <td>Funds come from the client or an authorised group company or family office.</td>
            </tr>
            <tr>
              <td className="doc-lbl">Changes</td>
              <td>A change in the number of passengers on a leg that changes the passenger fees is made by a revised agreement.</td>
            </tr>
          </tbody>
        </table>

        <Section>4 · Cancellation by the client</Section>
        <table className="doc-d">
          <thead>
            <tr>
              <th>Notice before first departure</th>
              <th className="n">Fee (% of total)</th>
            </tr>
          </thead>
          <tbody>
            {policy.length > 0
              ? policy.map((s) => (
                  <tr key={s.id}>
                    <td>{noticeText(s)}</td>
                    <td className="n">{s.feePercentage} %</td>
                  </tr>
                ))
              : ["More than ... days", "... to ... days", "Less than ... hours, or no-show"].map((t, i) => (
                  <tr key={t}>
                    <td>
                      <Ph label={t} />
                    </td>
                    <td className="n">
                      <Ph label={i === 2 ? "100 %" : "... %"} />
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
        <p className="text-[11.5px] text-[#4A5566] mt-1.5 mb-0">
          Cancellation must be in writing. Operating carrier charges, if higher than the scale above, pass through under <DocLink code="C3" />.
        </p>

        <Section>5 · Passengers, pets and weapons</Section>
        <p className="m-0">
          The client provides the details of every passenger, pet and weapon no later than {docsHours || 48} hours before each leg (annex, page 5).
          Passengers are at the departure terminal at least {checkInMinutes} minutes before departure.
        </p>

        <Section>6 · Terms and conditions</Section>
        <p className="m-0">
          This agreement incorporates <DocLink code="C1" />; <DocLink code="C3" />; and <DocLink code="C5" />, in the versions in force on the date
          of issue. If these documents and this agreement differ, this agreement applies.
        </p>
      </DocPage>

      {/* ───────── Page 3 · confirmations & signatures ───────── */}
      <DocPage footerLeft={footer} page={3} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} meta={[]} />

        <ConfirmBox className="mt-2">
          <div className="font-bold text-[#1E2D44] mb-2">By signing, the client confirms</div>
          <ul className="m-0 pl-0 list-none space-y-1.5 text-[12.5px]">
            {[
              `the flights, aircraft, passengers per leg and the price: ${docMoney(pricing.docTotal, cur)}, payable as in section 3;`,
              `having read and accepted C1 Brokerage Terms${versionOf("C1") ? ` ${versionOf("C1")}` : ""}, C3 Cancellation Policy${versionOf("C3") ? ` ${versionOf("C3")}` : ""} and C5 Privacy Notice${versionOf("C5") ? ` ${versionOf("C5")}` : ""};`,
              `that passenger, pet and weapon details will be provided ${docsHours || 48} hours before each leg;`,
              "that the person signing is authorised to sign for the client."
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <span className="text-[13px] leading-[1.35] font-semibold text-[#1E2D44] shrink-0">{signed ? "☑" : "☐"}</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </ConfirmBox>

        <Section className="mt-5">7 · Signatures</Section>
        <div className="grid grid-cols-2 gap-8 mt-3">
          <div>
            <Label className="mb-1.5">For the client</Label>
            <div className="doc-sig">
              {clientSig?.signatureImage ? (
                <img src={clientSig.signatureImage} alt="Client signature" className="h-[40px] object-contain" />
              ) : signed ? (
                <span>{clientSig?.name || clientSigner || party.name}</span>
              ) : null}
            </div>
            <div className="pt-2 text-[12px] space-y-0.5">
              <div className="font-bold text-[#1E2D44]">
                {clientSig?.name || clientSigner || <Ph label="Authorised person" />}
                {clientSig?.position ? `, ${clientSig.position}` : ""}
              </div>
              <div>{party.name}</div>
              <div className="text-[#4A5566]">
                {signed && (clientSig?.signedAt || booking.contractSignedBy)
                  ? `Signed ${clientSig?.method === "wet" ? "by hand" : "online"} ${fmtDate(clientSig?.signedAt) || signedDate || ""} · certificate page 6`
                  : "Date ____________ Place ____________"}
              </div>
            </div>
          </div>
          <div>
            <Label className="mb-1.5">For {brand}</Label>
            <div className="doc-sig">
              {counterSig?.signatureImage ? (
                <img src={counterSig.signatureImage} alt="Company signature" className="h-[40px] object-contain" />
              ) : counterSig?.name ? (
                <span>{counterSig.name}</span>
              ) : null}
            </div>
            <div className="pt-2 text-[12px] space-y-2 text-[#1E2D44]">
              {counterSig?.name ? (
                <>
                  <div className="font-bold">
                    {counterSig.name}
                    {counterSig.title && counterSig.title !== counterSig.name ? `, ${counterSig.title}` : ""}
                  </div>
                  <div className="text-[#4A5566]">Countersigned {fmtDate(counterSig.at)}</div>
                </>
              ) : (
                <>
                  <div>Name: ______________________________</div>
                  <div>Title: ______________________________</div>
                  <div>Date: ______________________________</div>
                </>
              )}
            </div>
          </div>
        </div>

        {!signed && (
          <GoldBox className="mt-6">
            <div>
              <strong>Sign online:</strong> <A href={links.signHref}>{links.signLabel}</A>
            </div>
            <div className="text-[11.5px] text-[#4A5566] mt-1">
              Through the secure link sent by email. Signing confirms the booking: the trip is created, the invoice is issued with the payment date above,
              and the passenger details request is sent. A wet-signed copy has the same effect once {brand} confirms receipt.
            </div>
          </GoldBox>
        )}
      </DocPage>

      {/* ───────── Page 4 · additional services & taxes ───────── */}
      <DocPage footerLeft={footer} page={4} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={<div className="text-[11px] font-medium text-[#4A5566]">Price details</div>} meta={[]} />
        <div className="doc-small">
          <Section className="mt-0">Additional services</Section>
          <ServiceTable booking={booking} showPrices={!opts.servicesOneLine && opts.showServicePrices} />

          <Section>Taxes</Section>
          <table className="doc-d">
            <tbody>
              <TaxRows asRows booking={booking} vat={pricing.vat} currency={cur} fallbackWording={vatText} />
            </tbody>
          </table>
          <p className="text-[#4A5566] mt-3 mb-0">
            Charter price ({docMoney(pricing.docCharterTotal, cur)}) includes passenger fees. Totals on page 1 are binding.
          </p>
        </div>
      </DocPage>

      {/* ───────── Page 5 · annex: pets and weapons per leg ───────── */}
      <DocPage footerLeft={footer} page={5} pages={pages}>
        <TitleBlock title="Charter agreement" id={number} extra={<div className="text-[11px] font-medium text-[#4A5566]">Annex · pets and weapons</div>} meta={[]} />
        <Section className="mt-0">Annex · pets and weapons per leg</Section>
        {hasAnnex ? (
          <table className="doc-d doc-small">
            <thead>
              <tr>
                <th>Item</th>
                <th>Details</th>
                <th>Travels with</th>
                {legsLive.map((_, i) => (
                  <th key={i} className="c">
                    Leg {i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(tripPets.length ? tripPets : legsLive.some((l) => petsOf(l)) ? [{ name: "Pet", species: "", breed: "", weightKg: 0, travels: "" }] : []).map((p: any, i: number) => (
                <tr key={`pet-${i}`}>
                  <td>Pet · {p.name || "—"}</td>
                  <td>{[p.species, p.breed, Number(p.weightKg) > 0 ? `${p.weightKg} kg` : "", p.travels].filter(Boolean).join(" · ") || "—"}</td>
                  <td>{p.owner || p.with || "—"}</td>
                  {legsLive.map((l, li) => (
                    <td key={li} className="c">
                      {petsOf(l) ? "✓" : "—"}
                    </td>
                  ))}
                </tr>
              ))}
              {weaponLegs.some(Boolean) && (
                <tr>
                  <td>Weapon</td>
                  <td>
                    {(weaponLegs.find(Boolean) as any)?.type || "—"}
                    {(weaponLegs.find(Boolean) as any)?.serialOrPermit ? ` · ${(weaponLegs.find(Boolean) as any).serialOrPermit}` : ""}
                  </td>
                  <td>{(weaponLegs.find(Boolean) as any)?.carriedByName ? `${(weaponLegs.find(Boolean) as any).carriedByName} (carrier)` : "—"}</td>
                  {weaponLegs.map((w, li) => (
                    <td key={li} className="c">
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
        <ul className="doc-small mt-3 pl-4 space-y-1 text-[#4A5566]">
          <li>Weapons travel only with the operating carrier’s written approval and valid permits for every country on the leg; permits are due 48 hours before the leg.</li>
          <li>Pets need their travel documents for each country; weight and cabin or hold are confirmed by the operating carrier.</li>
          <li>This annex is not shown on the client trip page. It goes to the operating carrier with the manifest.</li>
        </ul>
      </DocPage>

      {/* ───────── Page 6 · e-signature certificate ───────── */}
      <DocPage footerLeft={footer} page={6} pages={pages}>
        <TitleBlock
          title="Charter agreement"
          id={number}
          extra={<div className="text-[11px] font-medium text-[#4A5566]">{wetSigned ? "Signature record" : "E-signature certificate"}</div>}
          meta={[]}
        />
        <Section className="mt-0">{wetSigned ? "Signature record · signed by hand" : "E-signature certificate"}</Section>
        <table className="doc-d doc-small">
          <tbody>
            {(wetSigned
              ? [
                  [
                    "Document",
                    <span key="d">
                      <Oid id={number} className="oid-print" /> · 5 pages before this certificate
                    </span>
                  ],
                  [
                    "Signer",
                    clientSig?.name || wetSig?.signerName
                      ? `${clientSig?.name || wetSig?.signerName}${clientSig?.position || wetSig?.signerPosition ? `, ${clientSig?.position || wetSig?.signerPosition}` : ""} · for ${party.name}`
                      : "—"
                  ],
                  ["Method", "Signed by hand · copy confirmed by the desk"],
                  ["Signed on", clientSig?.signedAt || wetSig?.signedAt ? fmtDate(clientSig?.signedAt || wetSig?.signedAt) : "—"],
                  [
                    "Signed copy",
                    `${wetSig?.fileName || "uploaded file"}${wetSig?.receivedVia ? ` · received via ${wetSig.receivedVia}` : ""}${wetSig?.uploadedBy ? ` · uploaded by ${wetSig.uploadedBy}` : ""}${wetSig?.uploadedAt ? ` on ${fmtDate(wetSig.uploadedAt)}` : ""}`
                  ],
                  [
                    "Confirmed by",
                    `${wetSig?.confirmedBy || clientSig?.confirmedBy || "—"}${wetSig?.confirmedAt ? ` · ${fmtDate(wetSig.confirmedAt)} ${new Date(wetSig.confirmedAt).toISOString().slice(11, 16)} UTC` : ""}`
                  ],
                  ["Terms", ["C1", "C3", "C5"].map((c) => `${c}${versionOf(c) ? ` v${versionOf(c)}` : ""}`).join(" · ")],
                  [
                    "Countersigned",
                    counterSig ? `${[counterSig.name, counterSig.title && counterSig.title !== counterSig.name ? counterSig.title : ""].filter(Boolean).join(", ")} · ${fmtDate(counterSig.at)}` : "—"
                  ],
                  [
                    "Resulting records",
                    signed ? (
                      <span key="r">
                        <Oid id={String((booking as any).tripId || "")} className="oid-print" /> · invoice issued on signature
                      </span>
                    ) : (
                      "—"
                    )
                  ]
                ]
              : [
                  [
                    "Document",
                    <span key="d">
                      <Oid id={number} className="oid-print" /> · 5 pages before this certificate
                    </span>
                  ],
                  ["Signer", clientSig?.name ? `${clientSig.name}${clientSig.position ? `, ${clientSig.position}` : ""} · for ${party.name}` : "After signature"],
                  ["Email", clientSig?.email ? `${clientSig.email} · one-time code verified` : "—"],
                  ["Signed", clientSig?.signedAt ? `${fmtDate(clientSig.signedAt)} · ${new Date(clientSig.signedAt).toISOString().slice(11, 19)} UTC` : "—"],
                  ["Method", clientSig ? "Online with a one-time code" : "—"],
                  ["IP address", clientSig?.ip || "—"],
                  ["Confirmations ticked", clientSig ? "4 of 4" : "—"],
                  ["Terms accepted", ["C1", "C3", "C5"].map((c) => `${c}${versionOf(c) ? ` v${versionOf(c)}` : ""}`).join(" · ")],
                  [
                    "Countersigned",
                    counterSig
                      ? `${[counterSig.name, counterSig.title && counterSig.title !== counterSig.name ? counterSig.title : ""].filter(Boolean).join(", ")} · ${fmtDate(counterSig.at)}`
                      : "[name, title] · [date and time]"
                  ],
                  [
                    "Resulting records",
                    signed ? (
                      <span key="r">
                        <Oid id={String((booking as any).tripId || "")} className="oid-print" /> · invoice issued on signature
                      </span>
                    ) : (
                      "—"
                    )
                  ]
                ]
            ).map(([k, v], i) => (
              <tr key={i}>
                <td className="doc-lbl w-[30%]">{k}</td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocPage>
    </div>
  );
}
