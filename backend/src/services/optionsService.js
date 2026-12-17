/**
 * Options quotes (build pack §3 QuoteOption, §5, §6 F6).
 *
 * An options quote (quoteKind "options") carries 2–4 options A–D, each with its amounts worked out and frozen by
 * the quote builder (buying, company margin, Curator mark-up, charter price, taxes, client total). Option A is the
 * aircraft of the quote itself.
 *
 * Choosing an option creates the next version with that option only (QUO-ROOT-002); the other options are closed
 * as "not chosen" and the desk gets "Recheck availability". Nothing here books anything: the agreement is sent
 * only after the desk confirms availability, and the trip exists only once the agreement is signed.
 */

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const LETTERS = ['A', 'B', 'C', 'D'];

const isOptionsQuote = (b) => Boolean(b && b.quoteKind === 'options' && Array.isArray(b.options) && b.options.length > 1);

function optionOf(b, letter) {
  const L = String(letter || '').toUpperCase();
  return (Array.isArray(b && b.options) ? b.options : []).find((o) => o && String(o.letter).toUpperCase() === L) || null;
}

/** Photo addresses that load everywhere: https, and Wikimedia's real host (the catalogue names thumb.wikimedia.org). */
function fixPhoto(u) {
  const v = String(u || '').trim();
  if (!v || v.startsWith('__')) return '';
  return v.replace(/^http:\/\//i, 'https://').replace(/^https:\/\/thumb\.wikimedia\.org\//i, 'https://upload.wikimedia.org/');
}

/** What the Curator may see of an option: never buying price, company margin or operator. */
function curatorView(o, { recommended } = {}) {
  return {
    letter: o.letter,
    aircraft: o.aircraftName || '',
    category: o.category || '',
    year: o.year || null,
    seats: o.seats || null,
    lavatory: o.lavatory !== false,
    image: fixPhoto(o.image),
    sameAircraft: o.sameAircraft !== false,
    legs: o.sameAircraft === false ? (o.legs || []).map((l) => ({ legNo: l.legNo, aircraft: l.aircraftName || '', category: l.category || '' })) : [],
    clientTotal: r2(o.clientTotal),
    // The Curator's whole mark-up on this option (charter, fees, services when switched on)
    curatorMarkup: r2(o.curatorTotal !== undefined && o.curatorTotal !== null ? o.curatorTotal : o.curatorMarkup),
    currency: o.currency || 'EUR',
    recommended: Boolean(recommended),
    closed: Boolean(o.closed)
  };
}

/**
 * The fields of the next version when `letter` is chosen. Option A is the quote as built, so only the options
 * list changes; for B–D the aircraft, operator and prices of that option replace the quote's.
 */
function chosenVersionPatch(original, letter, { by = '' } = {}) {
  const o = optionOf(original, letter);
  if (!o) return null;
  const src = typeof original.toObject === 'function' ? original.toObject() : original;
  const patch = {
    quoteKind: 'single',
    options: [{ ...o, closed: false }],
    chosenOption: o.letter,
    chosenFromVersion: Number(src.quoteVersion) || 1,
    recommendedOption: o.letter,
    clientConfirmedAt: new Date(),
    clientConfirmedBy: by,
    quoteStatus: 'client_confirmed',
    status: 'quoted',
    // A new version starts its own document trail
    agreementSentAt: null,
    agreementSentBy: '',
    wetSignature: null,
    recheck: { status: 'pending', at: null, by: '', note: '' },
    // Its own signing key: the earlier version (closed) keeps the old one, so a link can never open the wrong version
    signToken: require('crypto').randomBytes(12).toString('hex')
  };
  if (o.letter === 'A') return patch;

  const legs = (Array.isArray(src.legs) ? src.legs : []).map((l) => ({ ...l }));
  const n = legs.length || 1;
  const legCharter = Array.isArray(o.legCharter) && o.legCharter.length === n ? o.legCharter : null;
  const legBuying = o.sameAircraft === false && Array.isArray(o.legs) && o.legs.length === n
    ? o.legs.map((x) => r2(x.buying))
    : (() => {
        const prev = legs.map((l) => Number(l.buyingPrice) || 0);
        const sum = prev.reduce((s, x) => s + x, 0);
        const out = prev.map((x) => r2(sum > 0 ? (o.buying * x) / sum : o.buying / n));
        const drift = r2(o.buying - out.reduce((s, x) => s + x, 0));
        if (out.length && drift) out[out.length - 1] = r2(out[out.length - 1] + drift);
        return out;
      })();
  // The option's legs as quoted (aircraft and the times worked out for it), saved by the quote builder
  const planFor = (i) => (Array.isArray(o.legPlan) ? o.legPlan.find((x) => Number(x && x.legNo) === i + 1) || null : null);
  const timesFor = (l, i) => {
    const p = planFor(i);
    if (!p || !Number(p.minutes)) return {};
    const m = Number(p.minutes);
    return {
      arrivalTimeLocal: p.arrives || l.arrivalTimeLocal,
      flightTimeMinutes: m,
      flightTimeFormatted: `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`,
      arrivalEdited: false
    };
  };
  const acFor = (i) => {
    const per = o.sameAircraft === false && Array.isArray(o.legs) ? o.legs[i] : null;
    const name = per ? per.aircraftName : o.aircraftName;
    const base = (legs[i] && legs[i].aircraft) || src.aircraft || {};
    return {
      ...base,
      name,
      model: name,
      category: (per ? per.category : o.category) || base.category || '',
      passengers: Number((per ? per.seats : o.seats) || 0) || base.passengers,
      yearOfManufacture: (per ? per.year : o.year) || null,
      yearOfRefurbishment: (per ? per.refurbished : o.refurbished) || null,
      registration: per ? '' : o.registration || '',
      imageExterior: (per ? per.image : o.image) || (planFor(i) && planFor(i).image) || '',
      imageInterior: (per ? per.cabinImage : o.cabinImage) || ''
    };
  };
  const opFor = (i) => {
    const per = o.sameAircraft === false && Array.isArray(o.legs) ? o.legs[i] : null;
    return { id: (per ? per.operatorId : o.operatorId) || '', name: (per ? per.operatorName : o.operatorName) || '' };
  };
  patch.legs = legs.map((l, i) => ({
    ...l,
    ...timesFor(l, i),
    aircraft: acFor(i),
    aircraftType: acFor(i).name,
    aircraftSpec: {
      ...(l.aircraftSpec || {}),
      name: acFor(i).name,
      category: acFor(i).category || undefined,
      categoryLabel: acFor(i).category || undefined,
      seats: acFor(i).passengers,
      yearOfMake: acFor(i).yearOfManufacture || undefined,
      yearOfRefurbishment: acFor(i).yearOfRefurbishment || undefined,
      lavatoryOnBoard: o.lavatory !== false,
      exteriorPhoto: acFor(i).imageExterior || undefined,
      cabinPhoto: acFor(i).imageInterior || undefined,
      extraPhotos: (o.sameAircraft === false && Array.isArray(o.legs) && o.legs[i] ? o.legs[i].extraPhotos : o.extraPhotos) || undefined
    },
    operatorId: opFor(i).id || l.operatorId,
    aircraftRegistration: o.sameAircraft === false ? '' : o.registration || '',
    yearOfMake: acFor(i).yearOfManufacture || undefined,
    seats: acFor(i).passengers,
    lavatoryOnBoard: o.lavatory !== false,
    buyingPrice: legBuying[i]
  }));
  patch.aircraft = acFor(0);
  // Photos of option A must not show for another aircraft
  patch.aircraftCustomImages = {
    exterior: o.sameAircraft === false ? '' : o.image || '',
    interior: o.sameAircraft === false ? '' : o.cabinImage || '',
    cabinViews: o.sameAircraft === false ? [] : Array.isArray(o.extraPhotos) ? o.extraPhotos : []
  };
  patch.legOperators = patch.legs.map((l, i) => ({
    legNumber: i + 1,
    operatorId: opFor(i).id,
    operatorName: opFor(i).name,
    operatorStatus: '',
    aircraftName: l.aircraft.name,
    buyingPrice: legBuying[i]
  }));
  const op = src.operator || {};
  patch.operator = { ...op, legalName: opFor(0).name || op.legalName, tradingName: opFor(0).name || op.tradingName, accountHolder: opFor(0).name || op.accountHolder };
  if (legCharter) {
    patch.legPricing = legCharter.map((c, i) => ({ legNumber: i + 1, buyingPrice: legBuying[i], margin: r2(c - legBuying[i]), charterPrice: r2(c), passengerFee: 0 }));
  }
  const p = src.pricing || {};
  const extras = r2(o.extras);
  patch.pricing = {
    ...p,
    flightPrice: r2(o.buying),
    operatorCost: r2(o.buying),
    companyMargin: r2(o.companyMargin),
    agentCommission: r2(o.curatorMarkup),
    subtotal: r2(o.charterPrice + extras),
    vatAmount: r2(o.taxes),
    totalFlightPrice: r2(o.clientTotal),
    // The chosen option's own payment prices: left as they were, the agreement and the signing page showed
    // option A's bank transfer price for option B (CA-FE1015-004 asked for 18,546.40 on a 20,834.40 booking)
    bankTransferPrice: r2(o.clientTotal),
    charterPriceTotal: p.cardSurchargeMode ? r2(o.clientTotal) : Math.ceil(r2(r2(o.clientTotal) * 1.03) / 100) * 100,
    // Price engine (§11): the option's own totals and the Curator's breakdown
    ...(o.curatorTotal !== undefined && o.curatorTotal !== null ? { curatorTotal: r2(o.curatorTotal) } : {}),
    ...(o.companyTotal !== undefined && o.companyTotal !== null ? { companyTotal: r2(o.companyTotal) } : {}),
    ...(Array.isArray(o.breakdown) ? { curatorBreakdown: o.breakdown } : {}),
    charterDocPrice: r2(o.charterPrice)
  };
  // Services printed at this option's client prices (they follow the option's tier when the margins switch is on)
  if (o.serviceClient && typeof o.serviceClient === 'object' && Array.isArray(src.manualServices)) {
    patch.manualServices = src.manualServices.map((x) => {
      const v = o.serviceClient[x.id] !== undefined ? o.serviceClient[x.id] : o.serviceClient[`custom-${x.id}`];
      return v !== undefined ? { ...x, price: r2(v) } : x;
    });
  }
  if (Array.isArray(o.taxLines)) patch.taxLines = o.taxLines;
  if (o.taxSummary) patch.taxSummary = o.taxSummary;
  // Floating fleet line on the documents follows the chosen option (§20)
  patch.floatingFleet = Boolean(o.floatingFleet);
  patch.operatorPendingApproval = false;
  // Per-leg charter prices on documents only for an option priced per leg (build pack R-075)
  patch.docOptions = { ...(src.docOptions || {}), showPricePerLeg: o.sameAircraft === false };
  // The builder's saved inputs describe option A: point them at the chosen option, so "Revise" opens with it
  // (aircraft, operator, buying price, and the offered margins as fixed amounts). Services and fees stay.
  const bs = src.builderState && typeof src.builderState === 'object' ? { ...src.builderState } : null;
  if (bs) {
    const fleetLike = (i) => {
      const a = acFor(i);
      return { ...(bs.selectedAircraft || {}), name: a.name, category: a.category || (bs.selectedAircraft || {}).category, passengers: a.passengers, imageExterior: a.imageExterior || '', imageInterior: '' };
    };
    bs.selectedAircraft = fleetLike(0);
    bs.sameAircraftOnAllLegs = o.sameAircraft !== false;
    if (opFor(0).id) bs.selectedOperatorId = opFor(0).id;
    bs.operatorFlightCost = r2(o.buying);
    if (Array.isArray(bs.multiLegs)) {
      bs.multiLegs = bs.multiLegs.map((m, i) => ({
        ...m,
        aircraft: fleetLike(i),
        operatorId: opFor(i).id || m.operatorId,
        buyingPrice: legBuying[i] !== undefined ? legBuying[i] : m.buyingPrice,
        yearOfMake: acFor(i).yearOfManufacture || undefined,
        seats: acFor(i).passengers,
        lavatoryOnBoard: o.lavatory !== false,
        exteriorPhoto: acFor(i).imageExterior || undefined,
        cabinPhoto: undefined
      }));
    }
    bs.companyMarginOverride = true;
    bs.companyMarginOverrideAmount = r2(o.companyMargin);
    bs.agentMarginOverride = true;
    bs.agentMarginOverrideAmount = r2(o.curatorMarkup);
    // The rate the client accepted with this option. A booking revision recomputes the Curator's mark-up as
    // rate × (buying + company margin): left at the quote's first rate, a revision would silently move the
    // price (a 4 % option revised at 5 % charged the client 1 % of the charter extra).
    const base = r2(Number(o.buying) || 0) + r2(Number(o.companyMargin) || 0);
    if (base > 0 && Number(o.curatorMarkup) > 0) bs.agentMarginTierPct = Math.round((r2(o.curatorMarkup) / base) * 100 * 1e6) / 1e6;
    else if (Number(o.curatorMarkupPct) >= 0 && o.curatorMarkupPct !== undefined && o.curatorMarkupPct !== null) bs.agentMarginTierPct = Number(o.curatorMarkupPct);
    patch.builderState = bs;
  }
  return patch;
}

module.exports = { fixPhoto, LETTERS, isOptionsQuote, optionOf, curatorView, chosenVersionPatch };
