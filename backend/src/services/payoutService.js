/**
 * Curator payouts (build pack §5 Payout, §7 F13).
 *
 * One payout per booked trip; amount = the Curator mark-up amount of the signed (current) version.
 *   not_due     the last flight has not flown yet
 *   blocked     flown, but the client has not paid in full (reason shown)
 *   ready       7 days after the last flight and paid in full → task for the MD
 *   authorised  the Super admin (MD) pressed Authorise → Curator notified
 *   paid        Finance recorded the bank transfer reference
 * The first three are worked out from the trip; "authorised" and "paid" are stored on the trip (payout field).
 */
const { ensureLedger, computeLedger, round2, DAY } = require('./ledgerService');

const tokenOf = (b) => String(b.tripId || '').replace(/^TRI-/i, '');
const pad3 = (n) => String(Number(n) || 1).padStart(3, '0');

function lastFlight(b) {
  const legs = (b.legs || []).filter((l) => l && !l.isCancelled && l.flightDate);
  if (!legs.length) return null;
  const l = legs[legs.length - 1];
  const t = String(l.arrivalTimeLocal || l.departureTimeLocal || '23:59').match(/(\d{1,2})[:.h]?(\d{2})/);
  const d = new Date(`${String(l.flightDate).slice(0, 10)}T${t ? t[1].padStart(2, '0') : '23'}:${t ? t[2] : '59'}:00Z`);
  return isNaN(d.getTime()) ? null : d;
}

// The Curator's whole mark-up (§11): charter, passenger fees and, when switched on, services. Older versions
// saved only the charter mark-up (agentCommission).
const markupOf = (b) => {
  const p = (b && b.pricing) || {};
  if (p.curatorTotal !== undefined && p.curatorTotal !== null && !isNaN(Number(p.curatorTotal))) return round2(p.curatorTotal);
  return round2(p.agentCommission || p.agentMargin || 0);
};

/** The payout of one booked trip version (lean or document), or null when there is no Curator mark-up. */
function payoutOf(b, now = Date.now()) {
  if (!b || !b.agentEmail) return null;
  const amount = markupOf(b);
  if (!(amount > 0)) return null;
  const doc = { ...(typeof b.toObject === 'function' ? b.toObject() : b) };
  ensureLedger(doc);
  const l = computeLedger(doc);
  const open = round2(l.totals.openBalance);
  const netDue = round2(l.totals.netDue);
  const last = lastFlight(b);
  const stored = b.payout || {};
  const readyAt = last ? new Date(last.getTime() + 7 * DAY) : null;
  let status;
  let reason = '';
  if (b.isCancelled) {
    status = 'cancelled';
    reason = 'Trip cancelled';
  } else if (stored.paidAt || b.curatorPayoutPaid) status = 'paid';
  else if (stored.authorisedAt) status = 'authorised';
  else if (!last || last.getTime() > now) {
    status = 'not_due';
    reason = 'Last flight not flown yet';
  } else if (netDue > 0 && open > 0.005) {
    status = 'blocked';
    reason = `Client has not paid in full (${l.currency} ${open.toLocaleString('en-GB', { minimumFractionDigits: 2 })} open)`;
  } else if (readyAt && readyAt.getTime() > now) {
    status = 'not_due';
    reason = `Ready 7 days after the last flight (${readyAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })})`;
  } else status = 'ready';
  const pct =
    Number(b.pricing && b.pricing.operatorCost) + Number(b.pricing && b.pricing.companyMargin) > 0
      ? Math.round((amount / (Number(b.pricing.operatorCost) + Number(b.pricing.companyMargin))) * 1000) / 10
      : Number(b.commissionPercentage) || 0;
  const token = tokenOf(b);
  return {
    id: `PO-${token}-${pad3(b.quoteVersion)}`,
    token,
    trip: `TRI-${token}`,
    agreement: `CA-${token}-${pad3(b.quoteVersion)}`,
    bookingId: b.id || String(b._id),
    curatorName: b.agentName || '',
    curatorEmail: String(b.agentEmail || '').toLowerCase(),
    client: l.clientName,
    amount,
    ratePct: pct,
    currency: l.currency,
    lastFlight: last ? last.toISOString() : null,
    readyAt: readyAt ? readyAt.toISOString() : null,
    status,
    reason,
    paidInFull: !(netDue > 0 && open > 0.005),
    authorisedAt: stored.authorisedAt || null,
    authorisedBy: stored.authorisedBy || '',
    paidAt: stored.paidAt || null,
    bankRef: stored.bankRef || ''
  };
}

const STATUS_LABEL = {
  not_due: 'Not due',
  blocked: 'Blocked',
  ready: 'Ready · with the MD',
  authorised: 'Authorised by MD',
  paid: 'Paid',
  cancelled: 'Cancelled'
};

module.exports = { payoutOf, lastFlight, STATUS_LABEL, markupOf };
