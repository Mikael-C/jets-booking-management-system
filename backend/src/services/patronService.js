/**
 * Patron (OrbAero Curator app, build pack › Patron): a setting on the Curator, replacing the "Founding" tier.
 * A Patron introduces clients with a personal code (/c/{code}) and earns a referral fee (patronFeePct, standard
 * 3 %) on each introduced client's flights in the 3-booking window, paid by bank transfer or kept as flight credit.
 *
 *   isPatron(user, tier)        the setting, or the old Founding tier while the setting was never made
 *                               (the old "Patron" tier name is a token tier, not this setting)
 *   summary(user)               code, fee, totals (allocated, pending, paid, credit), introductions and flights
 */
const Introduction = require('../models/Introduction');
const Booking = require('../models/Booking');
const I = require('./introService');

const DEFAULT_FEE_PCT = 3;
const DAY = 24 * 60 * 60 * 1000;

function isPatron(user, tier) {
  if (user && typeof user.isPatron === 'boolean') return user.isPatron;
  // Two tiers, Patron and Curator: before the setting existed, Founding (and the Patron tier) were Patrons
  return ['founding', 'patron'].includes(String(tier || (user && user.curatorTier) || '').toLowerCase());
}

/** The one tier name shown everywhere: Patron or Curator. */
const tierLabel = (user) => (isPatron(user, user && user.curatorTier) ? 'Patron' : 'Curator');

const feePctOf = (user) => {
  const n = Number(user && user.patronFeePct);
  return Number.isFinite(n) && user.patronFeePct !== null && user.patronFeePct !== undefined ? n : DEFAULT_FEE_PCT;
};

const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9@+]/g, '');
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function lastFlightOf(b) {
  const dates = (b.legs || [])
    .filter((l) => l && !l.isCancelled && l.flightDate)
    .map((l) => new Date(`${String(l.flightDate).slice(0, 10)}T23:59:00Z`).getTime())
    .filter((t) => Number.isFinite(t));
  return dates.length ? Math.max(...dates) : null;
}
function firstFlightOf(b) {
  const dates = (b.legs || [])
    .filter((l) => l && !l.isCancelled && l.flightDate)
    .map((l) => String(l.flightDate).slice(0, 10))
    .sort();
  return dates[0] || '';
}
const tokenOf = (b) => String(b.tripId || b.tripNumber || '').replace(/^TRI-/i, '').split('-')[0];

/** Each introduction with the booked trips that count for it (same client, inside its window, at most 3). */
function matchTrips(intros, booked) {
  const ordered = [...intros].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  return ordered.map((i, idx) => {
    const same = (j) => (norm(j.phone) && norm(j.phone) === norm(i.phone)) || norm(j.clientName) === norm(i.clientName);
    // A rescan starts a fresh window unless the Patron's rule was "continues" (then it adds none)
    const continuation = i.rescanFresh === false && ordered.slice(0, idx).some(same);
    const next = ordered.slice(idx + 1).find((j) => same(j) && j.rescanFresh !== false);
    const from = new Date(i.createdAt).getTime();
    const to = continuation ? from : next ? new Date(next.createdAt).getTime() : Infinity;
    const seen = new Set();
    const trips = booked
      .filter((b) => {
        const at = new Date(b.contractSignedDate || b.createdAt || 0).getTime();
        if (at < from || at >= to) return false;
        const c = b.client || {};
        return (norm(i.phone) && norm(c.phone) === norm(i.phone)) || (i.email && norm(c.email) === norm(i.email)) || norm(c.fullName) === norm(i.clientName) || norm(c.companyName) === norm(i.clientName);
      })
      .sort((a, b) => new Date(a.contractSignedDate || a.createdAt) - new Date(b.contractSignedDate || b.createdAt))
      .filter((b) => {
        const k = String(b.tripId || b._id);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, continuation ? 0 : i.windowBookings || 3);
    return { intro: i, trips, windowN: continuation ? 0 : i.windowBookings || 3 };
  });
}

async function summary(user) {
  const code = await I.codeFor(user);
  const feePct = feePctOf(user);
  const email = String(user.email || '').toLowerCase();
  const intros = await Introduction.find({ curatorId: user._id }).sort({ createdAt: -1 }).limit(500).lean();
  const booked = intros.length
    ? await Booking.find({ agentEmail: { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }, isBooked: true, isDeleted: { $ne: true } })
        .select('agentEmail client tripId tripNumber createdAt contractSignedDate pricing legs status isCancelled tripCancellation')
        .lean()
        .catch(() => [])
    : [];
  const live = booked.filter((b) => !b.isCancelled && !b.tripCancellation && String(b.status || '').toLowerCase() !== 'cancelled');
  const matched = matchTrips(intros, live);
  const now = Date.now();
  const flights = [];
  const currencies = {};
  matched.forEach(({ intro, trips }) =>
    trips.forEach((b) => {
      const price = Number(b.pricing && b.pricing.totalFlightPrice) || 0;
      const currency = (b.pricing && b.pricing.currency) || 'EUR';
      const last = lastFlightOf(b);
      const flown = ['completed', 'flown'].includes(String(b.status || '').toLowerCase()) || (last !== null && last < now);
      currencies[currency] = (currencies[currency] || 0) + 1;
      flights.push({
        ref: `TRI-${tokenOf(b)}`,
        client: intro.clientName,
        date: firstFlightOf(b),
        amount: round2((price * feePct) / 100),
        currency,
        status: flown ? 'Earned' : 'Pending flight',
        introductionId: String(intro._id)
      });
    })
  );
  const currency = Object.keys(currencies).sort((a, b) => currencies[b] - currencies[a])[0] || 'EUR';
  const inCur = flights.filter((f) => f.currency === currency);
  const earned = inCur.filter((f) => f.status === 'Earned').reduce((s, f) => s + f.amount, 0);
  const pending = inCur.filter((f) => f.status !== 'Earned').reduce((s, f) => s + f.amount, 0);
  const payouts = (user.patronPayouts || []).filter((p) => (p.currency || 'EUR') === currency);
  const paid = payouts.filter((p) => p.method !== 'flight_credit').reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const credited = payouts.filter((p) => p.method === 'flight_credit').reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const introductions = matched
    .map(({ intro, trips, windowN }) => {
      const stage = trips.some((b) => {
        const last = lastFlightOf(b);
        return ['completed', 'flown'].includes(String(b.status || '').toLowerCase()) || (last !== null && last < now);
      })
        ? 'Earned'
        : trips.length
          ? 'Booked'
          : intro.status === 'closed'
            ? 'Closed'
            : 'With the desk';
      return { id: String(intro._id), client: intro.clientName, at: intro.createdAt, stage, source: intro.source, requestRef: intro.requestRef || '', bookings: trips.length, bookingsLeft: Math.max(0, windowN - trips.length) };
    })
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  return {
    referralCode: code,
    feePct,
    status: user.agreementSignedAt ? 'active' : 'pending',
    allocated: round2(Math.max(0, earned - paid - credited)),
    pending: round2(pending),
    paid: round2(paid),
    credit: round2(Math.max(0, credited - (Number(user.patronCreditUsed) || 0))),
    currency,
    payoutPreference: user.payoutPreference || 'bank_transfer',
    introductions,
    flights: flights.sort((a, b) => String(b.date).localeCompare(String(a.date))),
    payouts: (user.patronPayouts || []).map((p) => ({ id: p.id, amount: p.amount, currency: p.currency, method: p.method, tripRef: p.tripRef, at: p.at })),
    // Apple / Google Wallet passes need the pass certificate and issuer account (not set up yet)
    walletPassUrl: process.env.PATRON_WALLET_PASS_URL ? `${process.env.PATRON_WALLET_PASS_URL.replace(/\/$/, '')}/${encodeURIComponent(code)}` : '',
    agreement: user.agreementSignedAt ? `Patron terms accepted ${new Date(user.agreementSignedAt).toISOString().slice(0, 10)}` : 'Sign your Curator agreement to activate your code',
    window: (() => {
      const R = require('./introRules');
      const r = R.introRulesOf(user);
      return {
        bookings: r.window,
        rescan: r.rescan === 'continue' ? 'A new introduction of the same client continues the same window' : `A new introduction of the same client starts a fresh ${r.window}`,
        goesTo: R.introRulesText(r).goesToText
      };
    })(),
    landingPath: `/c/${code}`
  };
}

module.exports = { isPatron, tierLabel, feePctOf, summary, DEFAULT_FEE_PCT, DAY };
