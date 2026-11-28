"use client";

import React from "react";
import AircraftSearchSelect from "@/components/common/AircraftSearchSelect";
import { OPTION_LETTERS, blankOption, type OptionLetter, type QuoteOption } from "@/lib/quoteOptions";

/**
 * Quote builder · step 04 options (build pack §6 F4 step 3): tabs Option A–D and "+ Add option".
 * Option A is the aircraft built above. B–D: switch "Same aircraft and operator on all legs"; on, one operator,
 * aircraft and buying price; off, one row per leg with its own operator, aircraft and buying price.
 * Margins can be fixed as amounts; empty means tier % and Curator rate.
 */

interface OperatorChoice {
  id: string;
  name: string;
}

const field = "w-full bg-white border border-[var(--line)] rounded-lg px-3 py-2 text-[13px] text-[var(--ink)] focus:outline-none focus:border-slate-400";
const label = "block text-[12px] font-semibold text-[var(--muted)] mb-1";

function MoneyInput({ value, onChange, placeholder }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string }) {
  const [text, setText] = React.useState(value === null || value === undefined ? "" : String(value));
  React.useEffect(() => {
    setText(value === null || value === undefined ? "" : String(value));
  }, [value]);
  return (
    <input
      inputMode="decimal"
      className={`${field} font-mono text-right`}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const raw = text.replace(/[^0-9.,-]/g, "").replace(/,/g, "");
        if (!raw) return onChange(null);
        const n = Math.round(parseFloat(raw) * 100) / 100;
        onChange(isNaN(n) ? null : n);
      }}
    />
  );
}

export function OptionsEditor({
  enabled,
  onToggle,
  options,
  setOptions,
  active,
  setActive,
  legLabels,
  operators,
  optionA,
  money
}: {
  enabled: boolean;
  onToggle: (on: boolean) => void;
  options: QuoteOption[];
  setOptions: (next: QuoteOption[]) => void;
  active: OptionLetter;
  setActive: (l: OptionLetter) => void;
  legLabels: string[];
  operators: OperatorChoice[];
  optionA: { aircraft: string; operator: string; buying: number };
  money: (n: number) => string;
}) {
  const used = ["A", ...options.map((o) => o.letter)];
  const nextLetter = OPTION_LETTERS.find((l) => !used.includes(l));
  const current = options.find((o) => o.letter === active) || null;
  const update = (patch: Partial<QuoteOption>) => setOptions(options.map((o) => (o.letter === active ? { ...o, ...patch } : o)));
  const updateLeg = (i: number, patch: Partial<QuoteOption["legs"][number]>) =>
    current && update({ legs: current.legs.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const add = () => {
    if (!nextLetter) return;
    setOptions([...options, blankOption(nextLetter, legLabels.length)]);
    setActive(nextLetter);
  };
  const remove = (letter: OptionLetter) => {
    // Letters stay in order A, B, C, D after a removal
    const left = options.filter((o) => o.letter !== letter).map((o, i) => ({ ...o, letter: OPTION_LETTERS[i + 1] }));
    setOptions(left);
    setActive((left[0]?.letter as OptionLetter) || "A");
  };

  return (
    <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-base font-bold text-[var(--ink)] m-0">Options</h3>
          <p className="text-[12px] text-[var(--muted)] m-0">Offer 2 to 4 aircraft (A–D) on one quote. The client chooses one; the desk then rechecks it.</p>
        </div>
        <label className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink)] cursor-pointer">
          <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
          Offer options
        </label>
      </div>

      {enabled && (
        <>
          <div className="flex items-center gap-1 border-b border-[var(--line)] overflow-x-auto">
            <button
              type="button"
              onClick={() => setActive("A")}
              className={`px-3.5 py-2 text-[13px] font-semibold border-b-2 -mb-px ${active === "A" ? "border-[var(--ink)] text-[var(--ink)]" : "border-transparent text-[var(--muted)]"}`}
            >
              Option A
            </button>
            {options.map((o) => (
              <button
                key={o.letter}
                type="button"
                onClick={() => setActive(o.letter)}
                className={`px-3.5 py-2 text-[13px] font-semibold border-b-2 -mb-px ${active === o.letter ? "border-[var(--ink)] text-[var(--ink)]" : "border-transparent text-[var(--muted)]"}`}
              >
                Option {o.letter}
              </button>
            ))}
            {nextLetter && (
              <button type="button" onClick={add} className="px-3.5 py-2 text-[13px] font-semibold text-blue-600 hover:underline">
                + Add option
              </button>
            )}
          </div>

          {active === "A" || !current ? (
            <div className="text-[13px] text-[var(--ink)] space-y-1">
              <div>
                <b>{optionA.aircraft || "Aircraft not chosen yet"}</b>
                {optionA.operator ? ` · ${optionA.operator}` : ""}
              </div>
              <div className="text-[var(--muted)]">Option A is the aircraft, operator and buying price set above ({money(optionA.buying)}).</div>
              {options.length === 0 && <div className="text-amber-700">Add at least one more option, or switch options off.</div>}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-[13px] text-[var(--ink)] cursor-pointer">
                  <input type="checkbox" checked={current.sameAircraft} onChange={(e) => update({ sameAircraft: e.target.checked })} />
                  Same aircraft and operator on all legs
                </label>
                <button type="button" onClick={() => remove(current.letter)} className="text-[13px] text-rose-700 hover:underline">
                  Remove option {current.letter}
                </button>
              </div>

              {current.sameAircraft ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <span className={label}>Operator</span>
                    <select
                      className={field}
                      value={current.operatorId || ""}
                      onChange={(e) => {
                        const op = operators.find((o) => o.id === e.target.value);
                        update({ operatorId: op?.id || "", operatorName: op?.name || "" });
                      }}
                    >
                      <option value="">Choose…</option>
                      {operators.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <span className={label}>Aircraft</span>
                    <AircraftSearchSelect
                      value={current.aircraftName}
                      onChange={(ac) =>
                        update({
                          aircraftName: ac.name,
                          category: ac.categoryLabel || String(ac.category || ""),
                          seats: Number(ac.passengers) || null,
                          year: Number((ac as any).yearOfManufacture) || null,
                          image: String((ac as any).imageExterior || "")
                        })
                      }
                    />
                  </div>
                  <div>
                    <span className={label}>Built</span>
                    <input className={field} inputMode="numeric" value={current.year || ""} onChange={(e) => update({ year: Number(e.target.value.replace(/\D/g, "").slice(0, 4)) || null })} />
                  </div>
                  <div>
                    <span className={label}>Seats</span>
                    <input className={field} inputMode="numeric" value={current.seats || ""} onChange={(e) => update({ seats: Number(e.target.value.replace(/\D/g, "").slice(0, 3)) || null })} />
                  </div>
                  <div>
                    <span className={label}>Registration (optional)</span>
                    <input className={field} value={current.registration || ""} onChange={(e) => update({ registration: e.target.value.toUpperCase().slice(0, 12) })} />
                  </div>
                  <label className="flex items-center gap-2 text-[13px] text-[var(--ink)] mt-6">
                    <input type="checkbox" checked={current.lavatory !== false} onChange={(e) => update({ lavatory: e.target.checked })} />
                    Lavatory on board
                  </label>
                  <div>
                    <span className={label}>Buying price · whole trip</span>
                    <MoneyInput value={current.buyingTotal || null} onChange={(v) => update({ buyingTotal: v || 0 })} />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {current.legs.map((l, i) => (
                    <div key={i} className="grid grid-cols-1 md:grid-cols-[120px_1fr_1fr_160px] gap-2 items-end border-b border-[var(--line)] pb-2">
                      <div className="text-[13px] font-semibold text-[var(--ink)]">
                        Leg {i + 1}
                        <div className="text-[12px] font-normal text-[var(--muted)] font-mono">{legLabels[i]}</div>
                      </div>
                      <div>
                        <span className={label}>Operator</span>
                        <select
                          className={field}
                          value={l.operatorId || ""}
                          onChange={(e) => {
                            const op = operators.find((o) => o.id === e.target.value);
                            updateLeg(i, { operatorId: op?.id || "", operatorName: op?.name || "" });
                          }}
                        >
                          <option value="">Choose…</option>
                          {operators.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className={label}>Aircraft</span>
                        <AircraftSearchSelect
                          value={l.aircraftName}
                          onChange={(ac) =>
                            updateLeg(i, {
                              aircraftName: ac.name,
                              category: ac.categoryLabel || String(ac.category || ""),
                              seats: Number(ac.passengers) || null,
                              year: Number((ac as any).yearOfManufacture) || null
                            })
                          }
                        />
                      </div>
                      <div>
                        <span className={label}>Buying price</span>
                        <MoneyInput value={l.buying || null} onChange={(v) => updateLeg(i, { buying: v || 0 })} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <div>
                  <span className={label}>Company margin · fixed amount (empty = tier %)</span>
                  <MoneyInput value={current.companyMarginOverride} onChange={(v) => update({ companyMarginOverride: v })} placeholder="Tier %" />
                </div>
                <div>
                  <span className={label}>Curator mark-up · fixed amount (empty = Curator rate)</span>
                  <MoneyInput value={current.curatorMarkupOverride} onChange={(v) => update({ curatorMarkupOverride: v })} placeholder="Curator rate" />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export interface PricedOptionRow {
  letter: OptionLetter;
  aircraft: string;
  buying: number;
  companyMargin: number;
  companyMarginPct: number;
  curatorMarkup: number;
  curatorMarkupPct: number;
  charterPrice: number;
  extras: number;
  taxes: number;
  clientTotal: number;
  problems: string[];
}

/** Step 06: table of options (build pack §6 F4 step 6). Amounts lead; % is a small hint. */
export function OptionsPriceTable({
  rows,
  recommended,
  setRecommended,
  money,
  hasCurator
}: {
  rows: PricedOptionRow[];
  recommended: OptionLetter;
  setRecommended: (l: OptionLetter) => void;
  money: (n: number) => string;
  hasCurator: boolean;
}) {
  const td = "px-3 py-2 text-right font-mono text-[13px] text-[var(--ink)] whitespace-nowrap";
  const hint = (pct: number) => <div className="text-[12px] text-[var(--muted)] font-sans">{pct} %</div>;
  return (
    <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-3">
      <div>
        <h3 className="text-base font-bold text-[var(--ink)] m-0">Options · price</h3>
        <p className="text-[12px] text-[var(--muted)] m-0">
          Each option&apos;s margin tier comes from its own buying price. Fees and services are the same for every option; taxes follow each charter price.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-[var(--line)]">
              <th className="px-3 py-2 text-left text-[12px] font-semibold text-[var(--muted)]">Option</th>
              <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Buying</th>
              <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Company margin</th>
              {hasCurator && <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Curator mark-up</th>}
              <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Charter price</th>
              <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Fees + services</th>
              <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Taxes</th>
              <th className="px-3 py-2 text-right text-[12px] font-semibold text-[var(--muted)]">Client total</th>
              <th className="px-3 py-2 text-center text-[12px] font-semibold text-[var(--muted)]">Recommended</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.letter} className="border-b border-[var(--line)] align-top">
                <td className="px-3 py-2 text-[13px] text-[var(--ink)]">
                  <b>{r.letter}</b> · {r.aircraft || "—"}
                  {r.problems.length > 0 && <div className="text-[12px] text-amber-700">{r.problems[0]}</div>}
                </td>
                <td className={td}>{money(r.buying)}</td>
                <td className={td}>
                  {money(r.companyMargin)}
                  {hint(r.companyMarginPct)}
                </td>
                {hasCurator && (
                  <td className={td}>
                    {money(r.curatorMarkup)}
                    {hint(r.curatorMarkupPct)}
                  </td>
                )}
                <td className={td}>{money(r.charterPrice)}</td>
                <td className={td}>{money(r.extras)}</td>
                <td className={td}>{money(r.taxes)}</td>
                <td className={`${td} font-bold`}>{money(r.clientTotal)}</td>
                <td className="px-3 py-2 text-center">
                  <input type="radio" name="recommended-option" checked={recommended === r.letter} onChange={() => setRecommended(r.letter)} aria-label={`Recommend option ${r.letter}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
