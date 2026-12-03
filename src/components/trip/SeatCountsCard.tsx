"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { LegRow } from "@/lib/legPassengers";

const eur = (n: number) => `€ ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sgn = (n: number) => (n > 0 ? `+ ${eur(n)}` : n < 0 ? `− ${eur(-n)}` : eur(0));

type FeeItem = { description?: string; amount: number; charged: "pax" | "flat"; legs: number[] };

/**
 * Trip → Passengers · change the booked passenger count of a leg (client change 8, build pack §7 F9).
 * If the change alters the passenger fees it is a new version (revised agreement, invoice difference, new brief):
 * the builder opens on the revision with the new counts. Otherwise it is saved on the current version and logged.
 */
export default function SeatCountsCard({
  bookingId,
  version,
  legs,
  seatsOf,
  feeItems,
  onSaveSame
}: {
  bookingId: string;
  version: string;
  legs: LegRow[];
  seatsOf: (i: number) => number;
  feeItems: FeeItem[];
  onSaveSame: (counts: number[], what: string) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<number[]>(() => legs.map((l) => l.pax));
  React.useEffect(() => setDraft(legs.map((l) => l.pax)), [legs]);

  const feesFor = (counts: number[]) =>
    feeItems.reduce((a, f) => {
      if (f.charged !== "pax") return a + 0; // flat fees do not follow the count
      return a + (f.legs || []).reduce((s, n) => s + (Number(f.amount) || 0) * (Number(counts[n - 1]) || 0), 0);
    }, 0);
  const oldFees = useMemo(() => feesFor(legs.map((l) => l.pax)), [legs, feeItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const newFees = useMemo(() => feesFor(draft), [draft, feeItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = draft.some((n, i) => n !== legs[i]?.pax);
  const feeChange = Math.round((newFees - oldFees) * 100) / 100;
  const overSeats = draft.map((n, i) => ({ n, s: seatsOf(i) })).some((x) => x.s > 0 && x.n > x.s);
  const desc = draft
    .map((n, i) => (n !== legs[i]?.pax ? `leg ${i + 1} passengers ${legs[i]?.pax} → ${n}` : ""))
    .filter(Boolean)
    .join(", ");
  const nextVersion = String((parseInt(version, 10) || 1) + 1).padStart(3, "0");

  return (
    <div className="card">
      <h2>Passenger counts · booked seats</h2>
      <div className="note" style={{ marginBottom: 10 }}>
        <b>Rule:</b> if the change alters the passenger fees, it is a new version (-{nextVersion}): revised agreement, invoice difference and a new brief. If the
        fees stay the same, it is saved on -{version} and logged.
      </div>
      <table>
        <thead>
          <tr>
            <th>Leg</th>
            <th>Passengers</th>
            <th>Seats</th>
          </tr>
        </thead>
        <tbody>
          {legs.map((l, i) => {
            const s = seatsOf(i);
            return (
              <tr key={l.index}>
                <td>
                  <b>{i + 1}</b> · {l.from} → {l.to}
                </td>
                <td>
                  <span style={{ display: "inline-flex", alignItems: "center", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
                    <button type="button" className="btn sm" style={{ border: 0, borderRadius: 0 }} onClick={() => setDraft((d) => d.map((v, j) => (j === i ? Math.max(1, v - 1) : v)))}>
                      −
                    </button>
                    <b style={{ minWidth: 30, textAlign: "center" }}>{draft[i]}</b>
                    <button type="button" className="btn sm" style={{ border: 0, borderRadius: 0 }} onClick={() => setDraft((d) => d.map((v, j) => (j === i ? v + 1 : v)))}>
                      +
                    </button>
                  </span>
                  {draft[i] !== l.pax && <span className="mu"> was {l.pax}</span>}
                </td>
                <td>{s ? draft[i] > s ? <span className="pill bad">{draft[i]} &gt; {s}</span> : <span className="pill ok">{draft[i]} of {s}</span> : <span className="mu">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {changed && (
        <div className="row" style={{ marginTop: 8 }}>
          <span>Passenger fees at cost</span>
          <span>
            {eur(oldFees)} → {eur(newFees)} <b>({sgn(feeChange)})</b>
          </span>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, marginTop: 10 }}>
        {overSeats && <span className="pill bad">A leg exceeds the aircraft seats. Not allowed.</span>}
        {changed && !overSeats && (feeChange !== 0 ? (
          <button
            type="button"
            className="btn p"
            onClick={() => router.push(`/bookings/${encodeURIComponent(bookingId)}/revise?change=fees&pax=${draft.join(",")}`)}
          >
            Create revision -{nextVersion}
          </button>
        ) : (
          <button type="button" className="btn p" onClick={() => onSaveSame(draft, `${desc} · fees unchanged`)}>
            Save change
          </button>
        ))}
        {!changed && <span className="mu">Use the steppers to change a leg’s count.</span>}
      </div>
      {changed && !overSeats && feeChange !== 0 && (
        <div className="mu" style={{ marginTop: 6 }}>
          Opens the revision with these counts; the fee margins are added in the charter price as on the quote.
        </div>
      )}
    </div>
  );
}
