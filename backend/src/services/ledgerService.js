/**
 * Trip money ledger: invoices, credit notes and payments stored on the booking.
 *
 *  booking.invoices    [{ number, kind, purpose, line, amount, currency, versionLabel, issuedAt, dueDate,
 *                         status ('open' | 'combined' | 'void'), combinedInto, paymentLink, reminders[] }]
 *  booking.payments    [{ id, invoiceNumber, amount, method ('bank_transfer' | 'card'), provider, reference,
 *                         proofName, proofUrl, status ('proof_uploaded' | 'received'), receivedAt, createdAt, confirmedBy }]
 *  booking.creditNotes [{ id, number, against, direction ('credit' | 'charge'), reasonCategory, internalNote,
 *                         cancellationFeePct, amount, issuedAt }]
 *
 * Older trips (made before the ledger) get their charter invoice and payment written once, from the
 * booking's own figures (total, payment status, amount received).
 */
const crypto = require('crypto');

const DAY = 24 * 60 * 60 * 1000;
const TRANSFER_WINDOW_HOURS = 48;
/**
 * Rounds to the cent the way a person does on paper (half a cent rounds up). Plain Math.round(n * 100) gets
 * amounts such as 25,741.485 wrong (floating point stores it as 25,741.48499…), so the decimal string is used.
 */
const round2 = (n) => {
  const v = Number(n) || 0;
  if (!Number.isFinite(v)) return 0;
  // toPrecision(15) drops floating-point noise from a product (24,871 × 1.035 = 25,741.484999…97)
  const a = Math.abs(Number(v.toPrecision(15)));
  let r = Number(`${Math.round(Number(`${a}e2`))}e-2`);
  if (!Number.isFinite(r)) r = Math.round(a * 100) / 100;
  return v < 0 ? -r : r;
};
const charterPriceFromTransfer = (bankTransferPrice) => {
  const b = round2(bankTransferPrice);
  if (!(b > 0)) return 0;
  return Math.ceil(round2(b * 1.03) / 100) * 100;
};
const pad3 = (n) => String(n || 1).padStart(3, '0');
const dayOf = (v) => {
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};
/** Due date of an invoice issued later (services, revisions, balances): on issue (Obi: 100 % on signature). */
const dueOnIssue = (issuedAt) => new Date(issuedAt || Date.now()).toISOString();

function tripToken(b) {
  const raw = String(b.tripId || b.tripNumber || b.quoteId || b.quoteReference || b.id || '');
  const m = raw.match(/([A-Z]{2}\d{3,6})/i);
  if (m) return m[1].toUpperCase();
  return raw.replace(/^(booking|trip|tri|quo)-/i, '').split('-')[0].toUpperCase() || 'TRIP';
}

const versionOf = (b) => pad3(b.quoteVersion);

/** The charter agreement of this version is signed and the desk has confirmed it (online or by hand). */
function hasSignedAgreement(b) {
  return Boolean(
    b &&
      (b.isContractSigned ||
        (b.contractSignature && b.contractSignature.signedAt) ||
        (b.wetSignature && b.wetSignature.confirmedAt))
  );
}

/**
 * A trip is booked only once the signed charter agreement is confirmed by the desk (isBooked is written then),
 * or when it is already in operation. "accepted", "paid", "booked" or "contract_signed" alone (older screens
 * could set them on a quote) count only with a signed agreement, so a confirmed quote never shows as a booking.
 */
function isBooked(b) {
  if (!b) return false;
  const s = String(b.status || '').toLowerCase();
  if (b.isBooked) return true;
  if (['confirmed', 'dispatched', 'in_flight', 'completed', 'flown'].includes(s)) return true;
  return ['booked', 'paid', 'accepted', 'contract_signed'].includes(s) && hasSignedAgreement(b);
}

function firstDeparture(b) {
  const leg = (b.legs || []).find((l) => !l.isCancelled) || (b.legs || [])[0];
  if (!leg || !leg.flightDate) return null;
  const t = String(leg.departureTimeLocal || '00:00').match(/(\d{1,2})[:.h]?(\d{2})/);
  const d = new Date(`${String(leg.flightDate).slice(0, 10)}T${t ? t[1].padStart(2, '0') : '00'}:${t ? t[2] : '00'}:00Z`);
  return isNaN(d.getTime()) ? null : d;
}

function routeLabel(b) {
  const legs = (b.legs || []).filter((l) => !l.isCancelled);
  if (!legs.length) return '';
  const code = (a) => (a && (a.icao || a.code)) || '';
  return [code(legs[0].origin), ...legs.map((l) => code(l.destination))].filter(Boolean).join(' → ');
}

const clientName = (b) => (b.client && (b.client.companyName || b.client.fullName)) || 'Client';

/** Credit notes saved by older screens have no direction: a note where the client owes money is a charge. */
function normalizeNote(n, idx) {
  const amount = Math.abs(Number(n.amount ?? n.netBalance ?? 0)) || 0;
  let direction = n.direction;
  if (!direction) direction = Number(n.clientOwes) > 0 && !(Number(n.weOweClient) > 0) ? 'charge' : 'credit';
  return {
    id: String(n.id || `cn-${idx}`),
    number: String(n.number || n.creditNoteNumber || `CN-${idx + 1}`),
    against: n.against || n.appliesTo || '',
    direction,
    reasonCategory: n.reasonCategory || (direction === 'charge' ? 'Additional service' : 'Credit'),
    internalNote: n.internalNote || n.reason || '',
    cancellationFeePct: Number(n.cancellationFeePct) || 0,
    amount: round2(amount),
    issuedAt: n.issuedAt || n.createdAt || toIsoFromGerman(n.issueDate || n.date) || null,
    // Sent to the Curator's trip page (older notes without the flag count as sent)
    sharedWithCurator: n.sharedWithCurator !== false,
    sharedAt: n.sharedAt || null
  };
}

function toIsoFromGerman(s) {
  if (!s) return null;
  const m = String(s).match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toISOString();
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function nextNumber(prefix, existing) {
  let n = 1;
  const taken = new Set(existing);
  while (taken.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

/** Writes the charter invoice (and payment, if already paid) for trips made before the ledger. Returns true if changed. */
function ensureLedger(doc, opts = {}) {
  if (!isBooked(doc) || doc.isCancelled) return false;
  if (Array.isArray(doc.invoices) && doc.invoices.length > 0) return false;
  const t = tripToken(doc);
  const v = versionOf(doc);
  const total = round2(doc.pricing && doc.pricing.totalFlightPrice);
  const notes = (doc.creditNotes || []).map(normalizeNote);
  const charges = notes.filter((n) => n.direction === 'charge').reduce((s, n) => s + n.amount, 0);
  const charterAmount = round2(Math.max(0, total - charges));
  const dep = firstDeparture(doc);
  const stored = String(doc.invoiceNumber || '');
  // A number without its running -n (INV-FE1013-002) gets -1, so every invoice reads INV-ROOT-v-n
  const legacyNumber = /^INV-[A-Z0-9]+-\d{3}$/i.test(stored) ? `${stored}-1` : /^INV-/i.test(stored) ? stored : `INV-${t}-${v}-1`;
  // Issued when the agreement was signed; due on that day (Obi: 100 % on signature) unless Settings give days
  const issuedAt =
    toIsoFromGerman(doc.contractSignedDate) || toIsoFromGerman(doc.contractDate) || (doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString());
  const firstDueDays = Math.max(0, Number(opts.firstDueDays) || 0);
  doc.invoices = [
    {
      number: legacyNumber,
      kind: 'charter',
      purpose: 'Charter',
      line: `Charter · ${routeLabel(doc)}`,
      amount: charterAmount,
      currency: (doc.pricing && doc.pricing.currency) || 'EUR',
      versionLabel: `TRI-${t}-${v}`,
      issuedAt,
      dueDate: new Date(new Date(issuedAt).getTime() + firstDueDays * DAY).toISOString(),
      status: 'open',
      reminders: []
    }
  ];
  void dep;
  if (!Array.isArray(doc.payments) || doc.payments.length === 0) {
    const status = String(doc.paymentStatus || '').toLowerCase();
    const paidAmount = ['fully_paid', 'paid'].includes(status) ? total : Number(doc.amountReceived) || 0;
    if (paidAmount > 0) {
      doc.payments = [
        {
          id: `pay-${crypto.randomUUID()}`,
          invoiceNumber: legacyNumber,
          amount: round2(Math.min(paidAmount, charterAmount) || paidAmount),
          method: doc.paymentMethodChoice === 'card' ? 'card' : 'bank_transfer',
          provider: doc.paymentMethodChoice === 'card' ? 'Stripe' : '',
          reference: 'Recorded before the ledger',
          status: 'received',
          receivedAt: (doc.paidAt && new Date(doc.paidAt).toISOString()) || (doc.updatedAt && new Date(doc.updatedAt).toISOString()) || issuedAt,
          createdAt: new Date().toISOString()
        }
      ];
    }
  }
  // A booking deposit paid on the website form counts as a payment of the first invoice (D-4):
  // "Less booking deposit paid" on the agreement and the invoice
  const deposit = round2(Number(doc.depositPaid) || 0);
  if (deposit > 0 && !(doc.payments || []).some((p) => p && p.kind === 'deposit')) {
    doc.payments = [
      ...(doc.payments || []),
      {
        id: `pay-${crypto.randomUUID()}`,
        kind: 'deposit',
        invoiceNumber: legacyNumber,
        amount: round2(Math.min(deposit, charterAmount)),
        method: 'card',
        provider: 'Stripe',
        reference: `Booking deposit${doc.depositReference ? ` · ${doc.depositReference}` : ''}`,
        status: 'received',
        receivedAt: (doc.depositPaidAt && new Date(doc.depositPaidAt).toISOString()) || issuedAt,
        createdAt: new Date().toISOString()
      }
    ];
  }
  if (typeof doc.markModified === 'function') {
    doc.markModified('invoices');
    doc.markModified('payments');
  }
  return true;
}

/** Figures and rows for one trip version. */
function computeLedger(b, siblings = []) {
  const now = Date.now();
  const currency = (b.pricing && b.pricing.currency) || 'EUR';
  const notes = (b.creditNotes || []).map(normalizeNote);
  const payments = (b.payments || []).map((p) => ({ ...p, amount: round2(p.amount) }));
  const dep = firstDeparture(b);

  const invoices = (b.invoices || []).map((inv) => {
    const paid = round2(payments.filter((p) => p.invoiceNumber === inv.number && p.status === 'received').reduce((s, p) => s + p.amount, 0));
    const proof = payments.find((p) => p.invoiceNumber === inv.number && p.status === 'proof_uploaded');
    const credited = round2(notes.filter((n) => n.direction === 'credit' && n.against === inv.number).reduce((s, n) => s + n.amount, 0));
    const amount = round2(inv.amount);
    const open = round2(Math.max(0, amount - paid - credited));
    let status;
    if (inv.status === 'combined') status = 'combined';
    else if (inv.status === 'void') status = 'void';
    else if (credited > 0 && credited >= amount) status = 'credited';
    else if (open <= 0.005) status = 'paid';
    else if (proof) status = 'proof_uploaded';
    // Overdue from the day after the due date (an invoice due today is not overdue yet)
    else if (inv.dueDate && dayOf(inv.dueDate) && dayOf(inv.dueDate) < dayOf(now)) status = 'overdue';
    else if (paid > 0) status = 'part_paid';
    else status = 'unpaid';
    return { ...inv, amount, paid, credited, open, status, hasProof: Boolean(proof), linkSent: Boolean(inv.paymentLink && inv.paymentLink.url) };
  });

  // One balance everywhere (P1-6): credit notes and payments that point to no invoice (or more than it) are
  // applied to the open invoices, oldest first, so every invoice's open amount adds up to the trip balance
  {
    const numbers = new Set(invoices.filter((i) => i.status !== 'combined' && i.status !== 'void').map((i) => i.number));
    let spare = 0;
    notes
      .filter((n) => n.direction === 'credit')
      .forEach((n) => {
        if (!n.against || !numbers.has(n.against)) spare += n.amount;
      });
    payments
      .filter((p) => p.status === 'received')
      .forEach((p) => {
        if (!p.invoiceNumber || !numbers.has(p.invoiceNumber)) spare += p.amount;
      });
    invoices.forEach((inv) => {
      if (inv.status === 'combined' || inv.status === 'void') return;
      const over = round2(inv.paid + inv.credited - inv.amount);
      if (over > 0.005) spare += over;
    });
    spare = round2(spare);
    if (spare > 0.005) {
      invoices
        .filter((i) => i.open > 0.005 && i.status !== 'combined' && i.status !== 'void')
        .sort((a, b) => String(a.issuedAt || '').localeCompare(String(b.issuedAt || '')))
        .forEach((inv) => {
          if (spare <= 0.005) return;
          const take = round2(Math.min(spare, inv.open));
          inv.open = round2(inv.open - take);
          inv.applied = round2((inv.applied || 0) + take);
          spare = round2(spare - take);
          if (inv.open <= 0.005) inv.status = 'paid';
          else if (inv.status === 'unpaid') inv.status = 'part_paid';
        });
    }
  }

  const live = invoices.filter((i) => i.status !== 'combined' && i.status !== 'void');
  const charges = notes.filter((n) => n.direction === 'charge');
  const credits = notes.filter((n) => n.direction === 'credit');
  const invoiced = round2(live.reduce((s, i) => s + i.amount, 0) + charges.reduce((s, n) => s + n.amount, 0));
  const credited = round2(credits.reduce((s, n) => s + n.amount, 0));
  const netDue = round2(invoiced - credited);
  const received = round2(payments.filter((p) => p.status === 'received').reduce((s, p) => s + p.amount, 0));
  const openBalance = round2(netDue - received);

  const t = tripToken(b);
  const label = `TRI-${t}-${versionOf(b)}`;
  const rows = [];
  invoices.forEach((inv) => {
    rows.push({
      id: `inv-${inv.number}`,
      at: inv.issuedAt,
      version: inv.versionLabel || label,
      document: inv.number,
      docType: 'invoice',
      line: inv.line || inv.purpose,
      amount: inv.amount,
      status: inv.status,
      statusText: inv.replacedBy
        ? `Replaced by ${inv.replacedBy}`
        : inv.status === 'unpaid' && inv.linkSent
          ? 'Unpaid · pay link sent'
          : { unpaid: 'Unpaid', overdue: 'Overdue', part_paid: 'Part paid', paid: 'Paid', credited: 'Credited', combined: 'Combined', void: 'Void', proof_uploaded: 'Proof uploaded' }[inv.status]
    });
  });
  notes.forEach((n) => {
    rows.push({
      id: `cn-${n.id}`,
      at: n.issuedAt,
      version: label,
      document: n.number,
      docType: 'credit_note',
      line: n.direction === 'charge' ? `${n.reasonCategory}${n.internalNote ? ` · ${n.internalNote}` : ''}` : `Credit · ${n.reasonCategory}${n.against ? ` against ${n.against}` : ''}`,
      amount: n.direction === 'credit' ? -n.amount : n.amount,
      status: 'issued',
      statusText: 'Issued',
      internalNote: n.internalNote
    });
  });
  payments.forEach((p) => {
    rows.push({
      id: `pay-${p.id}`,
      at: p.receivedAt || p.createdAt,
      version: label,
      document: p.invoiceNumber || '—',
      docType: 'payment',
      line: `${p.method === 'card' ? `Card${p.provider ? ` · ${p.provider}` : ''}` : 'Bank transfer'}${p.reference ? ` · ${p.reference}` : ''}`,
      amount: p.amount,
      status: p.status,
      statusText: p.status === 'received' ? 'Received' : 'Proof uploaded · confirm',
      proofName: p.proofName,
      proofUrl: p.proofUrl,
      paymentId: p.id
    });
  });
  siblings
    .filter((s) => String(s._id) !== String(b._id))
    .forEach((s) => {
      const sl = `${isBooked(s) ? 'TRI' : 'QUO'}-${t}-${versionOf(s)}`;
      rows.push({
        id: `ver-${s._id}`,
        at: s.createdAt ? new Date(s.createdAt).toISOString() : null,
        version: sl,
        document: '—',
        docType: 'version',
        line: s.cancellationReason || (isBooked(s) ? 'Booked version' : 'Quote version'),
        amount: 0,
        status: s.isCancelled ? 'superseded' : isBooked(s) ? 'booked' : 'quote',
        statusText: s.isCancelled ? 'Revision' : isBooked(s) ? 'Booked' : 'Quote'
      });
    });
  rows.sort((x, y) => new Date(y.at || 0) - new Date(x.at || 0));

  const pPricing = b.pricing || {};
  const snapPricing = (b.documentSnapshot && b.documentSnapshot.pricing) || {};
  const cardSurchargeMode = Boolean(pPricing.cardSurchargeMode ?? snapPricing.cardSurchargeMode);
  // The total wins over a stale bank transfer price (option B chosen while option A's stayed on the record)
  const bankTransferPrice = round2(Number(pPricing.totalFlightPrice) > 0 ? pPricing.totalFlightPrice : pPricing.bankTransferPrice);
  const storedCard = round2(pPricing.charterPriceTotal);
  const charterPriceTotal = cardSurchargeMode ? bankTransferPrice : storedCard > 0 && storedCard >= bankTransferPrice ? storedCard : round2(charterPriceFromTransfer(bankTransferPrice));
  const transferDiff = round2(Math.max(0, charterPriceTotal - bankTransferPrice));
  const signedAtRaw =
    (b.contractSignature && b.contractSignature.signedAt) ||
    (b.wetSignature && b.wetSignature.confirmedAt) ||
    toIsoFromGerman(b.contractSignedDate) ||
    null;
  const signedMs = signedAtRaw ? new Date(signedAtRaw).getTime() : NaN;
  const transferDeadlineAt = Number.isFinite(signedMs) ? new Date(signedMs + TRANSFER_WINDOW_HOURS * 3600 * 1000).toISOString() : null;
  const hasDifferenceInvoice = invoices.some((i) => i.status !== 'void' && (i.kind === 'late_transfer' || i.kind === 'card_difference'));
  const transferWindowExpired = Boolean(
    !cardSurchargeMode &&
      transferDiff > 0.005 &&
      transferDeadlineAt &&
      Date.now() > new Date(transferDeadlineAt).getTime() &&
      openBalance > 0.005 &&
      !hasDifferenceInvoice
  );

  return {
    bookingId: b.id || String(b._id),
    revisedInvoice: revisedInvoicePlan(b, invoices, notes, label),
    tripToken: t,
    versionLabel: label,
    currency,
    clientName: clientName(b),
    clientEmail: (b.client && b.client.email) || '',
    departure: dep ? dep.toISOString() : null,
    totals: { invoiced, credited, netDue, received, openBalance },
    transferSettlement: {
      cardSurchargeMode,
      bankTransferPrice,
      charterPriceTotal,
      difference: transferDiff,
      signedAt: Number.isFinite(signedMs) ? new Date(signedMs).toISOString() : null,
      deadlineAt: transferDeadlineAt,
      windowExpired: transferWindowExpired,
      hasDifferenceInvoice
    },
    invoices,
    creditNotes: notes,
    payments,
    rows,
    nextCreditNoteNumber: nextNumber(`CN-${t}-${versionOf(b)}`, notes.map((n) => n.number)),
    nextInvoiceNumber: nextNumber(`INV-${t}-${versionOf(b)}`, invoices.map((i) => i.number))
  };
}

/** Invoices that make up the booking price (a revised total invoice replaces these; extras stay as they are). */
const PRICE_KINDS = new Set(['charter', 'supplementary', 'combined', 'remainder', 'revised_total', '']);

/**
 * After a booking revision the trip's price is spread over the original invoice and the revision's documents
 * (a credit note when the price went down, a supplementary invoice when it went up). The revised total invoice is
 * one invoice for the booking's new price that replaces them: each replaced invoice is closed with a credit note
 * for what is left on it, and its payments move to the new invoice, so the net due never changes.
 * Returns null when there is nothing to replace, else { needed, number?, amount, currency, replaces[], issued? }.
 */
function revisedInvoicePlan(b, invoices, notes, label) {
  if (!isBooked(b) || b.isCancelled || String(b.status || '').toLowerCase() === 'cancelled') return null;
  const live = invoices.filter((i) => !['combined', 'void', 'credited'].includes(i.status) && PRICE_KINDS.has(String(i.kind || '')));
  const parts = live.filter((i) => round2(i.amount - i.credited) > 0.005);
  const currency = (b.pricing && b.pricing.currency) || 'EUR';
  const issued = invoices.filter((i) => i.kind === 'revised_total' && i.versionLabel === label && i.status !== 'void').slice(-1)[0] || null;
  if (!parts.length) return issued ? { needed: false, issued: issued.number, amount: issued.amount, currency, replaces: issued.replaces || [] } : null;
  // Needed when the price sits on more than one invoice, or an invoice was partly credited by a revision
  const needed = parts.length > 1 || parts.some((i) => i.credited > 0.005);
  if (!needed) return issued ? { needed: false, issued: issued.number, amount: issued.amount, currency, replaces: issued.replaces || [] } : null;
  const amount = round2(parts.reduce((s, i) => s + (i.amount - i.credited), 0));
  return {
    needed: true,
    amount,
    currency,
    replaces: parts.map((i) => ({ number: i.number, amount: i.amount, credited: i.credited, paid: i.paid, open: i.open })),
    credits: notes.filter((n) => n.direction === 'credit' && parts.some((i) => i.number === n.against)).map((n) => n.number),
    issued: issued ? issued.number : null
  };
}

/**
 * Issues the revised total invoice on the booking document (see revisedInvoicePlan). Mutates doc.invoices,
 * doc.creditNotes and doc.payments; returns { invoice, creditNotes } or { error }.
 */
function issueRevisedInvoice(doc, { by = '' } = {}) {
  const plainDoc = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const l = computeLedger(plainDoc);
  const plan = l.revisedInvoice;
  if (!plan || !plan.needed) return { error: 'There is nothing to replace: the booking price is already on one invoice.' };
  const now = new Date().toISOString();
  const number = l.nextInvoiceNumber;
  const oldNumbers = plan.replaces.map((r) => r.number);
  // Each replaced invoice is closed with a credit note for what is left on it (an issued invoice is never rewritten)
  const taken = (plainDoc.creditNotes || []).map((n) => n && (n.number || n.creditNoteNumber)).filter(Boolean);
  const newNotes = plan.replaces.map((r) => {
    const cn = nextNumber(`CN-${l.tripToken}-${versionOf(plainDoc)}`, taken);
    taken.push(cn);
    return {
      id: `cn-${crypto.randomUUID()}`,
      number: cn,
      against: r.number,
      direction: 'credit',
      reasonCategory: 'Invoice replaced',
      internalNote: `${r.number} replaced by the revised total invoice ${number}`,
      amount: round2(r.amount - r.credited),
      issuedAt: now,
      currency: plan.currency,
      replacedBy: number,
      sharedWithCurator: true,
      sharedAt: now
    };
  });
  const newOnes = newNotes.map((n) => n.number);
  doc.creditNotes = [...newNotes, ...(plainDoc.creditNotes || [])];
  // Payments on the replaced invoices count towards the new one
  doc.payments = (plainDoc.payments || []).map((p) => (p && oldNumbers.includes(p.invoiceNumber) ? { ...p, invoiceNumber: number, movedFrom: p.invoiceNumber } : p));
  const dueDates = plan.replaces
    .map((r) => (l.invoices.find((i) => i.number === r.number) || {}).dueDate)
    .filter(Boolean)
    .sort();
  const invoice = {
    number,
    kind: 'revised_total',
    purpose: 'Charter',
    line: `Charter · ${routeLabel(plainDoc)} · revised total -${versionOf(plainDoc)}`,
    amount: plan.amount,
    currency: plan.currency,
    versionLabel: l.versionLabel,
    issuedAt: now,
    dueDate: dueDates[0] && new Date(dueDates[0]).getTime() > Date.now() ? dueDates[0] : now,
    status: 'open',
    replaces: oldNumbers,
    replacedCredits: plan.credits || [],
    reminders: [],
    createdBy: by
  };
  doc.invoices = [...(plainDoc.invoices || []).map((i) => (oldNumbers.includes(i.number) ? { ...i, replacedBy: number, replacedAt: now } : i)), invoice];
  doc.invoiceNumber = number;
  if (typeof doc.markModified === 'function') {
    doc.markModified('invoices');
    doc.markModified('payments');
    doc.markModified('creditNotes');
  }
  return { invoice, creditNotes: newOnes, replaced: oldNumbers };
}

/**
 * A booking revision (new version of a booked trip) keeps the trip's money records exactly as issued:
 * invoices, credit notes and payments come over unchanged, and the price difference of the new version is a
 * new document: a supplementary invoice INV-<trip>-<new version>-n when the total goes up, a credit note
 * CN-<trip>-<new version>-n when it goes down. An issued invoice is never rewritten (combining stays manual).
 * Returns { invoices, payments, creditNotes, adjustment } for the new version.
 */
function carryLedgerToRevision(prev, next, { by = '', dueDays = 0 } = {}) {
  const p = prev && typeof prev.toObject === 'function' ? prev.toObject() : prev || {};
  const clone = (a) => (Array.isArray(a) ? a.map((x) => (x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x)) : []);
  const invoices = clone(p.invoices);
  const payments = clone(p.payments);
  const creditNotes = clone(p.creditNotes);
  // The previous version never got its ledger written (older trip): write it from its own figures first
  if (!invoices.length && isBooked(p)) {
    const tmp = { ...p, invoices: [], payments: [], creditNotes: clone(p.creditNotes) };
    ensureLedger(tmp);
    invoices.push(...clone(tmp.invoices));
    if (!payments.length) payments.push(...clone(tmp.payments));
  }
  const t = tripToken(next.tripId ? next : p);
  const v = pad3(next.quoteVersion);
  const currency = (next.pricing && next.pricing.currency) || (p.pricing && p.pricing.currency) || 'EUR';
  const oldTotal = round2(p.pricing && p.pricing.totalFlightPrice);
  const newTotal = round2(next.pricing && next.pricing.totalFlightPrice);
  const delta = round2(newTotal - oldTotal);
  const now = new Date();
  let adjustment = null;
  const reason = String(next.revisionReason || next.changeSummary || '').trim();
  if (delta > 0.005) {
    const number = nextNumber(`INV-${t}-${v}`, invoices.map((i) => i.number));
    invoices.push({
      number,
      kind: 'supplementary',
      purpose: 'Booking revision',
      line: `Revision -${v}${reason ? ` · ${reason}` : ''} · difference to -${pad3(p.quoteVersion)}`,
      amount: delta,
      currency,
      versionLabel: `TRI-${t}-${v}`,
      issuedAt: now.toISOString(),
      // Later invoices are due on issue (Obi: 100 % on signature), or before the next leg if that is sooner
      dueDate: new Date(now.getTime() + Math.max(0, Number(dueDays) || 0) * DAY).toISOString(),
      status: 'open',
      reminders: [],
      createdBy: by
    });
    adjustment = { kind: 'invoice', number, amount: delta };
  } else if (delta < -0.005) {
    const number = nextNumber(`CN-${t}-${v}`, creditNotes.map((n) => n.number || n.creditNoteNumber));
    // Credited against the newest open invoice
    const target = invoices.filter((i) => i.status !== 'combined' && i.status !== 'void' && !i.replacedBy).slice(-1)[0];
    creditNotes.push({
      id: `cn-${crypto.randomUUID()}`,
      number,
      against: target ? target.number : '',
      direction: 'credit',
      reasonCategory: 'Booking revision',
      internalNote: `Revision -${v}${reason ? ` · ${reason}` : ''}`,
      amount: Math.abs(delta),
      issuedAt: now.toISOString(),
      currency,
      sharedWithCurator: true,
      sharedAt: now.toISOString()
    });
    adjustment = { kind: 'credit_note', number, amount: Math.abs(delta) };
  }
  return { invoices, payments, creditNotes, adjustment, delta, oldTotal, newTotal };
}

/** Keeps the booking's summary fields in step with the ledger (used by Overview, Payments, filters). */
function syncSummary(doc, ledger) {
  const { netDue, received, openBalance } = ledger.totals;
  doc.amountReceived = received;
  if (netDue > 0 && openBalance <= 0.005) {
    doc.paymentStatus = 'fully_paid';
    if (!doc.paidAt) doc.paidAt = new Date();
  } else if (received > 0) {
    doc.paymentStatus = 'deposit_paid';
  } else if (isBooked(doc)) {
    doc.paymentStatus = ledger.invoices.some((i) => i.status === 'overdue') ? 'overdue' : 'unpaid';
  }
}

module.exports = {
  dueOnIssue,
  revisedInvoicePlan,
  issueRevisedInvoice,
  carryLedgerToRevision,
  toIsoFromGerman,
  ensureLedger,
  computeLedger,
  syncSummary,
  tripToken,
  versionOf,
  isBooked,
  hasSignedAgreement,
  firstDeparture,
  routeLabel,
  clientName,
  nextNumber,
  round2,
  charterPriceFromTransfer,
  TRANSFER_WINDOW_HOURS,
  DAY
};
