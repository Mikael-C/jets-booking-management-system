/**
 * Client quote link, public (no login): a direct client sees the options and chooses one (build pack §6 F3, F6).
 *   GET  /api/public/quote/:token           the quote as the client sees it (no operator, no margins)
 *   POST /api/public/quote/:token/choose    choose an option → next version with that option; desk rechecks
 * The token is the quote version's signing key. Choosing does not book anything.
 */
const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const O = require('../services/optionsService');
const { expiryOf } = require('../services/curatorPortalService');
const { dutyDesk, notify } = require('../services/notificationService');
const { createAuditEntry } = require('../services/auditService');

const pad3 = (n) => String(Number(n) || 1).padStart(3, '0');
const tokenOf = (b) => String(b.tripId || '').replace(/^TRI-/i, '');
const code = (a) => (a && (a.icao || a.iata || a.code)) || '';

async function findQuote(token) {
  const t = String(token || '');
  if (t.length < 16 || t.length > 80 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
  return Booking.findOne({ signToken: t, isDeleted: { $ne: true } });
}

function view(doc) {
  const b = doc.toObject();
  const exp = expiryOf(b);
  const legs = (b.legs || []).filter((l) => !l.isCancelled);
  const ref = `QUO-${tokenOf(b)}-${pad3(b.quoteVersion)}`;
  return {
    ref,
    client: (b.client && (b.client.fullName || b.client.companyName)) || '',
    legs: legs.map((l, i) => ({ n: i + 1, route: `${code(l.origin)} → ${code(l.destination)}`, date: l.flightDate || '', departs: l.departureTimeLocal || '', pax: Number(l.paxCount) || (l.passengers || []).length || 0 })),
    expires: exp ? exp.toISOString() : null,
    isExpired: Boolean(exp && exp.getTime() < Date.now()),
    options: O.isOptionsQuote(b)
      ? b.options.map((o) => {
          const v = O.curatorView(o, { recommended: b.recommendedOption === o.letter });
          delete v.curatorMarkup;
          return v;
        })
      : [],
    chosenOption: b.chosenOption || null,
    // superseded: a newer version exists (after a choice the desk emails the agreement for that version)
    superseded: Boolean(b.isCancelled),
    hasCurator: Boolean(b.agentEmail)
  };
}

router.get('/:token', async (req, res) => {
  const doc = await findQuote(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'This quote link is not valid.' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: view(doc) });
});

router.post('/:token/choose', async (req, res) => {
  const doc = await findQuote(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'This quote link is not valid.' });
  if (doc.agentEmail) return res.status(409).json({ success: false, message: 'Your Curator confirms the option with the desk.' });
  if (doc.isCancelled) return res.status(409).json({ success: false, message: doc.chosenOption ? `Option ${doc.chosenOption} is already chosen.` : 'This quote has been replaced by a newer version.' });
  if (!O.isOptionsQuote(doc)) return res.status(400).json({ success: false, message: 'This quote has no options to choose from.' });
  const exp = expiryOf(doc.toObject());
  if (exp && exp.getTime() < Date.now()) return res.status(409).json({ success: false, message: 'This quote has expired. Please ask us to renew it.' });
  const letter = String((req.body && req.body.option) || '').toUpperCase();
  const opt = O.optionOf(doc, letter);
  if (!opt || opt.closed) return res.status(400).json({ success: false, message: 'Choose one of the options.' });
  const by = (doc.client && (doc.client.fullName || doc.client.email)) || 'Client';
  const { createNextVersion } = require('./quotes');
  const out = await createNextVersion(doc, O.chosenVersionPatch(doc, letter, { by }), {
    action: 'QUOTE_OPTION_CHOSEN',
    details: `Option ${letter} chosen by the client on the quote link`
  });
  if (out.error) return res.status(out.status).json({ success: false, message: out.error });
  await Booking.updateOne(
    { _id: doc._id },
    { $set: { options: doc.options.map((o) => ({ ...o, closed: o.letter !== letter, chosen: o.letter === letter })), chosenOption: letter } }
  ).catch(() => {});
  const nb = out.booking;
  const ref = `QUO-${tokenOf(nb)}-${pad3(nb.quoteVersion)}`;
  const people = await dutyDesk().catch(() => []);
  notify(people, {
    event: 'option_chosen',
    ref,
    title: `Recheck availability · ${ref} · option ${letter} (direct client)`,
    text: `${by} chose option ${letter} (${opt.aircraftName || ''}). Recheck the aircraft, then send the agreement.`,
    link: `/quotes/quo-${tokenOf(nb).toLowerCase()}-${pad3(nb.quoteVersion)}`,
    email: true,
    priority: 'high'
  }).catch(() => {});
  createAuditEntry({ user: null, userName: by, userRole: 'client', action: 'QUOTE_OPTION_CHOSEN', entityType: 'Quote', entityId: ref, details: `Option ${letter} chosen on the client quote link`, req }).catch(() => {});
  res.json({ success: true, data: { option: letter, ref } });
});

module.exports = router;
