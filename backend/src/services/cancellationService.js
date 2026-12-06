/**
 * Cancelling a booked trip (client change): the Curator or the desk asks, with a reason; the desk confirms.
 * Confirming applies the cancellation terms of the trip (as they were when the quote was issued): the fee is a
 * percentage of the trip total, by notice before the first departure. The desk can override the fee.
 * Accounting: credit notes against the trip's invoices for everything above the fee; payments received above the
 * fee show as a refund owed in the Money tab.
 */
const crypto = require('crypto');
const { computeLedger, firstDeparture, round2, DAY } = require('./ledgerService');

const REASONS = [
  'Client changed plans',
  'Trip no longer needed',
  'Dates changed',
  'Found another option',
  'Price',
  'Health or emergency',
  'Weather or operational',
  'Aircraft or operator issue',
  'Payment not received',
  'Other'
];

/** The cancellation terms that apply to this trip: the snapshot taken with the quote, else today's settings */
function policyFor(b, settings = {}) {
  const snap = b.documentSnapshot && Array.isArray(b.documentSnapshot.cancellationPolicy) ? b.documentSnapshot.cancellationPolicy : null;
  const list = snap && snap.length ? snap : Array.isArray(settings.cancellationPolicy) ? settings.cancellationPolicy : [];
  return list
    .filter((s) => s && Number.isFinite(Number(s.feePercentage)))
    .map((s) => ({ ...s, daysPriorMin: Number(s.daysPriorMin) || 0, daysPriorMax: s.daysPriorMax === null || s.daysPriorMax === undefined || s.daysPriorMax === '' ? null : Number(s.daysPriorMax), feePercentage: Number(s.feePercentage) }))
    .sort((a, b2) => b2.daysPriorMin - a.daysPriorMin);
}

/** Fee % from the terms for the notice given now (days before the first departure) */
function termsFee(policy, dep, now = Date.now()) {
  if (!dep) return { pct: policy.length ? Math.max(...policy.map((s) => s.feePercentage)) : 100, days: null, step: null };
  const days = (dep.getTime() - now) / DAY;
  if (days < 0) return { pct: 100, days: Math.floor(days), step: null, afterDeparture: true };
  const step = policy.find((s) => days >= s.daysPriorMin && (s.daysPriorMax === null || days < s.daysPriorMax + 1)) || null;
  if (step) return { pct: step.feePercentage, days: Math.floor(days), step };
  // Shorter notice than any step: the highest fee
  const pct = policy.length ? Math.max(...policy.map((s) => s.feePercentage)) : 100;
  return { pct, days: Math.floor(days), step: null };
}

/** What cancelling now means in money: fee, credit, refund owed */
function preview(b, settings, { feePct } = {}) {
  const policy = policyFor(b, settings);
  const dep = firstDeparture(b);
  const terms = termsFee(policy, dep);
  const pct = Number.isFinite(Number(feePct)) && feePct !== null && feePct !== '' ? Math.min(100, Math.max(0, Number(feePct))) : terms.pct;
  const l = computeLedger(b);
  const total = round2(l.totals.netDue);
  const fee = round2((total * pct) / 100);
  const credit = round2(Math.max(0, total - fee));
  const received = round2(l.totals.received);
  const refund = round2(Math.max(0, received - fee));
  const stillOwed = round2(Math.max(0, fee - received));
  return {
    currency: l.currency,
    departure: dep ? dep.toISOString() : null,
    daysBefore: terms.days,
    termsPct: terms.pct,
    termsStep: terms.step ? terms.step.description || '' : '',
    policy: policy.map((s) => ({ daysPriorMin: s.daysPriorMin, daysPriorMax: s.daysPriorMax, feePercentage: s.feePercentage, description: s.description || '' })),
    feePct: pct,
    overridden: Math.abs(pct - terms.pct) > 0.0001,
    total,
    fee,
    credit,
    received,
    refund,
    stillOwed,
    reasons: REASONS
  };
}

/**
 * Applies the cancellation on the booking document (not saved here): credit notes for the credit, the trip marked
 * cancelled with the reason, the request (if any) closed.
 */
function apply(doc, settings, { feePct, reason, note, by, requestedBy }) {
  const b = doc.toObject ? doc.toObject() : doc;
  const p = preview(b, settings, { feePct });
  const l = computeLedger(b);
  let left = p.credit;
  const now = new Date().toISOString();
  const notes = [];
  // Credit the newest invoices first, each up to what is left on it
  const invoices = l.invoices.filter((i) => !['combined', 'void'].includes(i.status) && i.amount - i.credited > 0.005).slice().reverse();
  let seq = l.nextCreditNoteNumber;
  const bump = (num) => {
    const m = String(num).match(/^(.*-)(\d+)$/);
    return m ? `${m[1]}${Number(m[2]) + 1}` : `${num}-1`;
  };
  for (const inv of invoices) {
    if (left <= 0.005) break;
    const amt = round2(Math.min(left, inv.amount - inv.credited));
    if (amt <= 0.005) continue;
    notes.push({
      id: `cn-${crypto.randomUUID()}`,
      number: seq,
      against: inv.number,
      direction: 'credit',
      reasonCategory: 'Cancellation',
      internalNote: `Trip cancelled · ${reason}${note ? ` · ${note}` : ''}`,
      cancellationFeePct: p.feePct,
      amount: amt,
      issuedAt: now,
      // The cancellation is confirmed by the desk and the Curator is told: its credit notes go to the trip page
      sharedWithCurator: true,
      sharedAt: now
    });
    seq = bump(seq);
    left = round2(left - amt);
  }
  doc.creditNotes = [...notes, ...(b.creditNotes || [])];
  // Status only: "isCancelled" means a replaced version, and the cancelled trip must stay in the lists
  doc.status = 'cancelled';
  doc.cancellationReason = reason;
  doc.tripCancellation = {
    at: now,
    by,
    requestedBy: requestedBy || by,
    reason,
    note: note || '',
    termsPct: p.termsPct,
    feePct: p.feePct,
    overridden: p.overridden,
    fee: p.fee,
    credit: p.credit,
    refund: p.refund,
    creditNotes: notes.map((n) => n.number)
  };
  if (doc.cancellationRequest) doc.cancellationRequest = { ...(b.cancellationRequest || {}), status: 'confirmed', closedAt: now, closedBy: by };
  if (typeof doc.markModified === 'function') {
    doc.markModified('creditNotes');
    doc.markModified('tripCancellation');
    doc.markModified('cancellationRequest');
  }
  return { preview: p, creditNotes: notes };
}

module.exports = { REASONS, policyFor, termsFee, preview, apply };
